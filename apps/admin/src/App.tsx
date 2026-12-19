import { useState, useMemo, useEffect, Fragment } from "react";
import {
  STAFF_USERS,
  AdminOrder,
  BulkInquiry,
  SupportTicket,
  CustomerProfile,
  CatalogueItem,
  DELIVERY_ZONES_CONFIG,
  PincodeEntry,
  StaffUser,
  AuditEntry,
  InventoryItem,
  StockMovementRecord,
  formatPrice,
} from "./data";
import { LogisticsTab } from "./components/LogisticsTab";
import { ThemeSwitcher } from "./components/ThemeSwitcher";
import { TeamRbacPanel } from "./components/TeamRbacPanel";
import { DeliverySlipModal } from "./components/DeliverySlipModal";
import { useTheme } from "./theme/ThemeContext";
import { parseInquiryLineItems } from "@tavistra/shared";
import { isTabPermitted, isActionPermitted, ROLE_TAB_PERMISSIONS, type AdminTabId } from "./rbac";

export interface ProposalLineItemInput {
  name: string;
  finish: string;
  quantity: number;
  unitPriceRupees: number;
}

export interface AdminProposal {
  id: string;
  quoteNumber: string;
  inquiryId?: string | null;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  deliveryPincode: string;
  projectSpecifications: string;
  status: "DRAFT" | "ISSUED" | "ACCEPTED" | "EXPIRED" | "SUPERSEDED";
  expiresAt: string;
  acceptedAt: string | null;
  linkedOrderId: string | null;
  linkedOrderNumber?: string | null;
  linkedOrderStatus?: string | null;
  versions: {
    id: string;
    versionNumber: number;
    specifications: string;
    lineItemsJson?: string | null;
    deliveryCharge?: number | string;
    quotedAmount: number;
    advanceRequired: number;
    estimatedLeadDays: number;
    validUntil?: string;
  }[];
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const raw = await res.text();
  let parsed: unknown = null;
  if (raw) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} (${url}): ${raw.slice(0, 140)}`);
      }
      throw new Error(`Invalid JSON response from ${url}`);
    }
  }
  if (!res.ok) {
    const errObj = (parsed && typeof parsed === "object" ? parsed : {}) as {
      error?: string;
      message?: string;
    };
    throw new Error(errObj.message || errObj.error || `HTTP ${res.status} from ${url}`);
  }
  if (parsed === null) {
    throw new Error(`Empty response body from ${url} (HTTP ${res.status})`);
  }
  return parsed as T;
}

export function parseQcImagesList(val: unknown): string[] {
  if (!val) return [];
  if (Array.isArray(val)) {
    return val
      .filter((u): u is string => typeof u === "string" && u.trim().length > 0)
      .map((u) => u.trim());
  }
  if (typeof val === "string") {
    try {
      const parsed = JSON.parse(val);
      if (Array.isArray(parsed)) {
        return parsed
          .filter((u): u is string => typeof u === "string" && u.trim().length > 0)
          .map((u) => u.trim());
      }
    } catch {
      return val
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }
  return [];
}



export default function App() {
  const { palette } = useTheme();
  const [activeTab, setActiveTab] = useState<AdminTabId>("COMMAND_CENTER");

  // Sub-workspace segmented navigation state
  const [consignmentsSubTab, setConsignmentsSubTab] = useState<"ORDERS" | "PRODUCTION">("ORDERS");
  const [catalogueSubTab, setCatalogueSubTab] = useState<"CATALOGUE" | "INVENTORY">("CATALOGUE");
  const [fulfillmentSubTab, setFulfillmentSubTab] = useState<"DISPATCH" | "PINCODES">("DISPATCH");
  const [conciergeSubTab, setConciergeSubTab] = useState<"CUSTOMERS" | "TICKETS" | "PROPOSALS">("CUSTOMERS");
  const [governanceSubTab, setGovernanceSubTab] = useState<"SETTINGS" | "TEAM" | "AUDIT">("SETTINGS");

  // Helper for cross-workbench deep-linking
  const navigateTo = (tab: AdminTabId, sub?: string) => {
    setActiveTab(tab);
    if (tab === "CONSIGNMENTS" && (sub === "ORDERS" || sub === "PRODUCTION")) {
      setConsignmentsSubTab(sub);
    } else if (tab === "CATALOGUE_INVENTORY" && (sub === "CATALOGUE" || sub === "INVENTORY")) {
      setCatalogueSubTab(sub);
    } else if (tab === "FULFILLMENT" && (sub === "DISPATCH" || sub === "PINCODES")) {
      setFulfillmentSubTab(sub);
    } else if (tab === "CLIENT_CONCIERGE" && (sub === "CUSTOMERS" || sub === "TICKETS" || sub === "PROPOSALS")) {
      setConciergeSubTab(sub);
    } else if (tab === "STUDIO_GOVERNANCE" && (sub === "SETTINGS" || sub === "TEAM" || sub === "AUDIT")) {
      setGovernanceSubTab(sub);
    }
  };

  // Authoritative PostgreSQL-backed operational state (zero hardcoded fallback data leakage)
  const [backendStatus, setBackendStatus] = useState<"connecting" | "connected" | "error">("connecting");
  const [backendError, setBackendError] = useState<string | null>(null);
  const [staffDirectory, setStaffDirectory] = useState<StaffUser[]>(STAFF_USERS);
  const [currentStaff, setCurrentStaff] = useState<StaffUser>(STAFF_USERS[0]);
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [inquiries, setInquiries] = useState<BulkInquiry[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [customers, setCustomers] = useState<CustomerProfile[]>([]);
  const [catalogue, setCatalogue] = useState<CatalogueItem[]>([]);
  const [pincodes, setPincodes] = useState<PincodeEntry[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditEntry[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [stockMovements, setStockMovements] = useState<StockMovementRecord[]>([]);
  const [proposals, setProposals] = useState<AdminProposal[]>([]);
  const [appliedMigrationsCount, setAppliedMigrationsCount] = useState<number | null>(null);
  const [schemaModelsCount, setSchemaModelsCount] = useState<number | null>(null);
  const [deliverySlipOrder, setDeliverySlipOrder] = useState<AdminOrder | null>(null);
  const [isSimulatingReply, setIsSimulatingReply] = useState(false);
  const [simReplyInput, setSimReplyInput] = useState("");
  const [pendingBayDelete, setPendingBayDelete] = useState<string | null>(null);

  // Proposal modal state
  const [isProposalModalOpen, setIsProposalModalOpen] = useState(false);
  const [proposalForm, setProposalForm] = useState<{
    inquiryId: string;
    customerName: string;
    customerEmail: string;
    customerPhone: string;
    deliveryPincode: string;
    lineItems: ProposalLineItemInput[];
    deliveryChargeRupees: number;
    estimatedLeadWeeks: number;
    notes: string;
  }>({
    inquiryId: "",
    customerName: "",
    customerEmail: "",
    customerPhone: "",
    deliveryPincode: "110001",
    lineItems: [
      { name: "Bespoke Walnut Credenza with aged brass trim", finish: "Hand-rubbed oil & antiqued brass", quantity: 1, unitPriceRupees: 65000 },
    ],
    deliveryChargeRupees: 3500,
    estimatedLeadWeeks: 4,
    notes: "Architectural private residence consignment. All joinery mortise-and-tenon.",
  });
  const [isSubmittingProposal, setIsSubmittingProposal] = useState(false);

  // Proposal Revision modal state (QOT-05)
  const [isRevisionModalOpen, setIsRevisionModalOpen] = useState(false);
  const [revisionQuote, setRevisionQuote] = useState<AdminProposal | null>(null);
  const [revisionForm, setRevisionForm] = useState<{
    lineItems: ProposalLineItemInput[];
    deliveryChargeRupees: number;
    estimatedLeadWeeks: number;
    notes: string;
  }>({
    lineItems: [],
    deliveryChargeRupees: 0,
    estimatedLeadWeeks: 4,
    notes: "",
  });
  const [isSubmittingRevision, setIsSubmittingRevision] = useState(false);

  // Proposal & Inquiry View Controls (TAV-07)
  const [proposalViewSegment, setProposalViewSegment] = useState<"ALL" | "PROPOSALS" | "INQUIRIES">("ALL");
  const [proposalSearchQuery, setProposalSearchQuery] = useState("");
  const [proposalStatusFilter, setProposalStatusFilter] = useState<"ALL" | "ACTIVE" | "ACCEPTED" | "CANCELLED" | "EXPIRED">("ALL");
  const [inquiryStatusFilter, setInquiryStatusFilter] = useState<"ALL" | "NEW" | "QUOTE_ISSUED" | "ORDER_CONFIRMED" | "ORDER_CANCELLED">("ALL");
  const [selectedInquiry, setSelectedInquiry] = useState<BulkInquiry | null>(null);
  const [selectedProposal, setSelectedProposal] = useState<AdminProposal | null>(null);
  const [copiedQuoteNumber, setCopiedQuoteNumber] = useState<string | null>(null);
  const [proposalsDonutView, setProposalsDonutView] = useState<"PIPELINE" | "STATUS" | "INQUIRIES">("PIPELINE");
  const [hoveredProposalSlice, setHoveredProposalSlice] = useState<string | null>(null);

  // Markdown Product Importer State
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [markdownInput, setMarkdownInput] = useState("");
  const [selectedMdFile, setSelectedMdFile] = useState<File | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [importFeedback, setImportFeedback] = useState<string | null>(null);

  // System Settings State
  const [maintenanceMode, setMaintenanceMode] = useState(false);
  const [studioHiatus, setStudioHiatus] = useState(false);
  const [announcementBanner, setAnnouncementBanner] = useState(
    "Studio craftsmanship running normally. All editions dispatched on schedule."
  );
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [settingsSaveSuccess, setSettingsSaveSuccess] = useState(false);

  // Invoice Seller Legal Entity Configuration State
  const [sellerDetails, setSellerDetails] = useState({
    legalEntityName: "VDesign",
    brandName: "Tavistra",
    businessUnitLine: "A business unit of VDesign",
    tagline: "Design-led lifestyle & architectural décor",
    registeredAddressLine1: "New Delhi Design Studio, Okhla Industrial Area Phase III",
    city: "New Delhi",
    state: "Delhi",
    stateCode: "07",
    pincode: "110045",
    country: "India",
    gstin: "07AAAFV1234A1Z5",
    pan: "AAAFV1234A",
    supportEmail: "support@tavistra.com",
    deskHours: "Mon – Fri, 10:00 AM – 5:00 PM IST",
  });
  const [isSavingSellerDetails, setIsSavingSellerDetails] = useState(false);
  const [sellerDetailsSaveSuccess, setSellerDetailsSaveSuccess] = useState(false);

  // Search & Filters
  const [orderSearch, setOrderSearch] = useState("");
  const [modeFilter, setModeFilter] = useState<"ALL" | "READY_STOCK" | "MADE_TO_ORDER">("ALL");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [ordersDonutView, setOrdersDonutView] = useState<"STATUS" | "MODE">("STATUS");
  const [hoveredDonutSlice, setHoveredDonutSlice] = useState<string | null>(null);
  const [selectedOrder, setSelectedOrder] = useState<AdminOrder | null>(null);
  const [refundUtrInput, setRefundUtrInput] = useState("");
  const [isUpdatingRefund, setIsUpdatingRefund] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [copiedLinkOrderId, setCopiedLinkOrderId] = useState<string | null>(null);

  // Auto-dismiss action feedback notification banner after 10 seconds
  useEffect(() => {
    if (!actionFeedback) return;
    const timer = setTimeout(() => {
      setActionFeedback(null);
    }, 10000);
    return () => clearTimeout(timer);
  }, [actionFeedback]);

  // Studio Overview state & filters
  const [overviewDomainFilter, setOverviewDomainFilter] = useState<"ALL" | "URGENT" | "COMMERCIAL" | "WORKSHOP" | "OPERATIONS" | "AUDIT">("ALL");
  const [urgentCategoryFilter, setUrgentCategoryFilter] = useState<string>("ALL");
  const [commercialLedgerFilter, setCommercialLedgerFilter] = useState<"ALL" | "SETTLED" | "STAGED" | "REFUND_PENDING" | "REFUND_ISSUED">("ALL");
  const [overviewAuditCategory, setOverviewAuditCategory] = useState<string>("ALL");
  const [overviewAuditSearch, setOverviewAuditSearch] = useState<string>("");
  const [syncCountdown, setSyncCountdown] = useState<number>(60);

  // Workshop Queue (Grace) State & Filters
  const [workshopSearchQuery, setWorkshopSearchQuery] = useState("");
  const [workshopFilter, setWorkshopFilter] = useState<"ALL" | "GRACE_LOCKED" | "RELEASE_ELIGIBLE" | "IN_WORKSHOP" | "CANCELLED">("ALL");
  const [workshopSortBy, setWorkshopSortBy] = useState<"GRACE_ASC" | "GRACE_DESC" | "DATE_DESC" | "AMOUNT_DESC">("GRACE_ASC");
  const [workshopDonutView, setWorkshopDonutView] = useState<"PIPELINE" | "BALANCE">("PIPELINE");
  const [hoveredWorkshopSlice, setHoveredWorkshopSlice] = useState<string | null>(null);

  // Ticket detail view & filters
  const [selectedTicket, setSelectedTicket] = useState<SupportTicket | null>(null);
  const [ticketReplyText, setTicketReplyText] = useState("");
  const [ticketStatusFilter, setTicketStatusFilter] = useState<string>("ALL");
  const [ticketPriorityFilter, setTicketPriorityFilter] = useState<string>("ALL");
  const [ticketCategoryFilter, setTicketCategoryFilter] = useState<string>("ALL");
  const [ticketSearchQuery, setTicketSearchQuery] = useState<string>("");
  const [ticketDonutView, setTicketDonutView] = useState<"STATUS" | "CATEGORY">("STATUS");
  const [hoveredTicketSlice, setHoveredTicketSlice] = useState<string | null>(null);
  const [isComposeTicketModalOpen, setIsComposeTicketModalOpen] = useState(false);
  const [isCreatingTicket, setIsCreatingTicket] = useState(false);
  const [composeTicketForm, setComposeTicketForm] = useState({
    name: "",
    email: "",
    phone: "",
    subject: "",
    category: "ORDER_INQUIRY" as const,
    priority: "NORMAL" as "NORMAL" | "HIGH" | "URGENT",
    orderNumber: "",
    initialMessage: "",
  });

  // Audit Search & Filter State
  const [auditSearchQuery, setAuditSearchQuery] = useState("");
  const [auditStaffFilter, setAuditStaffFilter] = useState("ALL");
  const [auditActionFilter, setAuditActionFilter] = useState("ALL");
  const [auditPage, setAuditPage] = useState(1);

  // Workflow Stage Gating Toggles
  const [workshopPipelineView, setWorkshopPipelineView] = useState<"ACTIONABLE_ONLY" | "FULL_PIPELINE">("ACTIONABLE_ONLY");
  const [dispatchPipelineView, setDispatchPipelineView] = useState<"READY_ONLY" | "FULL_PIPELINE">("READY_ONLY");

  // Standalone Inventory & Stock Management State
  const [inventorySearch, setInventorySearch] = useState("");
  const [inventoryCategoryFilter, setInventoryCategoryFilter] = useState("ALL");
  const [inventoryStockFilter, setInventoryStockFilter] = useState<"ALL" | "LOW_STOCK" | "OUT_OF_STOCK" | "HEALTHY">("ALL");
  const [inventoryDonutView, setInventoryDonutView] = useState<"STATUS" | "CATEGORY">("STATUS");
  const [inventoryDonutMetric, setInventoryDonutMetric] = useState<"SKUS" | "UNITS">("SKUS");
  const [hoveredInventorySlice, setHoveredInventorySlice] = useState<string | null>(null);
  const [adjustStockModalItem, setAdjustStockModalItem] = useState<InventoryItem | null>(null);
  const [adjustModalTab, setAdjustModalTab] = useState<"QUANTITY" | "LOCATION" | "THRESHOLDS">("QUANTITY");
  const [adjustStockForm, setAdjustStockForm] = useState<{
    type: "RESTOCK" | "MANUAL_ADJUSTMENT" | "RETURN_RESTOCK" | "FOUNDRY_RECEIPT" | "SCRAP_DISCREPANCY";
    quantityDelta: number;
    referenceId: string;
    notes: string;
  }>({
    type: "RESTOCK",
    quantityDelta: 5,
    referenceId: "",
    notes: "",
  });
  const [viewMovementsItem, setViewMovementsItem] = useState<InventoryItem | null>(null);
  const [locationBayModalItem, setLocationBayModalItem] = useState<InventoryItem | null>(null);
  const [locationBayInput, setLocationBayInput] = useState<string>("");
  const [isManageBaysModalOpen, setIsManageBaysModalOpen] = useState<boolean>(false);
  const [newBayNameInput, setNewBayNameInput] = useState<string>("");
  const [locationBayPresets, setLocationBayPresets] = useState<string[]>([
    "Delhi Studio Hub — Bay A1 (Clocks & Horology)",
    "Delhi Studio Hub — Bay A2 (Clocks & Horology)",
    "Delhi Studio Hub — Shelf S1 (Desk Objects)",
    "Delhi Studio Hub — Shelf S2 (Desk Objects)",
    "Delhi Studio Hub — Lighting Cage L1",
    "Delhi Studio Hub — Lighting Cage L2",
    "Delhi Studio Hub — Crated Haulage Bay H1",
    "Delhi Studio Hub — Crated Haulage Bay H2",
    "Delhi Studio Hub — Small Parts Bin B1",
    "Delhi Studio Hub — Small Parts Bin B2",
    "Delhi Studio Hub — Vault Mezzanine V1",
  ]);
  const [thresholdModalItem, setThresholdModalItem] = useState<InventoryItem | null>(null);
  const [thresholdMinInput, setThresholdMinInput] = useState<number>(2);
  const [thresholdMaxInput, setThresholdMaxInput] = useState<number>(50);

  // Centralized Order Cancellation, Refund & Statutory Credit Note State
  const [cancelOrderModal, setCancelOrderModal] = useState<AdminOrder | null>(null);
  const [cancelOrderReason, setCancelOrderReason] = useState<string>(
    "Statutory 7-day grace cooling cancellation (100% Pre-Production Refund)"
  );
  const [cancelOrderUtr, setCancelOrderUtr] = useState<string>("");
  const [cancelOrderGateway, setCancelOrderGateway] = useState<"PHONEPE_REFUND" | "BANK_NEFT_DIRECT">("PHONEPE_REFUND");
  const [isCancellingOrder, setIsCancellingOrder] = useState<boolean>(false);

  // Backup, Disaster Recovery & Maintenance State
  const [isGeneratingBackup, setIsGeneratingBackup] = useState(false);
  const [backupFeedback, setBackupFeedback] = useState<string | null>(null);
  const [maintenanceBypassToken, setMaintenanceBypassToken] = useState("");

  // Customer inspector & Directory Controls
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerProfile | null>(null);
  const [customerSearchQuery, setCustomerSearchQuery] = useState("");
  const [customerFilter, setCustomerFilter] = useState<"ALL" | "ACTIVE" | "HIGH_VALUE" | "GSTIN" | "PROSPECTS" | "GUESTS">("ALL");
  const [customerDonutView, setCustomerDonutView] = useState<"TIER" | "ACCOUNT_TYPE">("TIER");
  const [hoveredCustomerSlice, setHoveredCustomerSlice] = useState<string | null>(null);

  // Configurable Tier Thresholds
  const [tierThresholds, setTierThresholds] = useState<{ enterpriseRupees: number; primeRupees: number }>(() => {
    try {
      const saved = localStorage.getItem("tavistra_admin_tier_thresholds");
      if (saved) return JSON.parse(saved);
    } catch {}
    return { enterpriseRupees: 100000, primeRupees: 25000 };
  });
  const [isTierModalOpen, setIsTierModalOpen] = useState(false);
  const [tempEnterprise, setTempEnterprise] = useState("100000");
  const [tempPrime, setTempPrime] = useState("25000");

  // Client Dossier Communication State
  const [dossierTab, setDossierTab] = useState<"HISTORY" | "COMMUNICATIONS" | "TICKETS" | "QUOTES">("HISTORY");
  const [composeSubject, setComposeSubject] = useState("");
  const [composeBody, setComposeBody] = useState("");
  const [simulateReplyBody, setSimulateReplyBody] = useState("");
  const [customerCommunications, setCustomerCommunications] = useState<Array<{
    id: string;
    customerEmail: string;
    sender: "STUDIO" | "CUSTOMER";
    senderName: string;
    subject: string;
    body: string;
    channel: "EMAIL";
    timestamp: string;
  }>>([]);

  // Product Review Modal
  const [reviewedProduct, setReviewedProduct] = useState<CatalogueItem | null>(null);

  // QC Photos Review Modal
  const [qcOrderModal, setQcOrderModal] = useState<AdminOrder | null>(null);
  const [qcNotesInput, setQcNotesInput] = useState("");
  const [qcImageInput, setQcImageInput] = useState("");
  const [isUploadingQc, setIsUploadingQc] = useState(false);
  const [qcUploadError, setQcUploadError] = useState<string | null>(null);
  const [isQcDraggingOver, setIsQcDraggingOver] = useState(false);

  // AWB Edit State
  const [editingAwbId, setEditingAwbId] = useState<string | null>(null);
  const [carrierInput, setCarrierInput] = useState("");
  const [awbInput, setAwbInput] = useState("");

  // Logistics & Consignments Tab State
  const [dispatchSearchQuery, setDispatchSearchQuery] = useState("");
  const [dispatchStatusFilter, setDispatchStatusFilter] = useState<"ALL" | "READY_AWB" | "TRANSIT" | "BLOCKED" | "DELIVERED">("ALL");
  const [dispatchCarrierFilter, setDispatchCarrierFilter] = useState<string>("ALL");
  const [dispatchDonutView, setDispatchDonutView] = useState<"STATUS" | "CARRIER">("STATUS");
  const [hoveredDispatchSlice, setHoveredDispatchSlice] = useState<string | null>(null);

  // Catalogue & Variants Tab State
  const [catalogueSearchQuery, setCatalogueSearchQuery] = useState("");
  const [catalogueModeFilter, setCatalogueModeFilter] = useState<"ALL" | "READY_STOCK" | "MADE_TO_ORDER" | "QUOTE_ONLY">("ALL");
  const [catalogueCategoryFilter, setCatalogueCategoryFilter] = useState<string>("ALL");
  const [catalogueStatusFilter, setCatalogueStatusFilter] = useState<"ALL" | "PUBLISHED" | "DRAFT">("ALL");
  const [catalogueDonutView, setCatalogueDonutView] = useState<"MODE" | "CATEGORY" | "STATUS">("MODE");
  const [hoveredCatalogueSlice, setHoveredCatalogueSlice] = useState<string | null>(null);
  const [expandedCatalogueItemIds, setExpandedCatalogueItemIds] = useState<Set<string>>(new Set());



  // Photo gallery & variant inspection state in Review Specs modal
  const [reviewActiveImage, setReviewActiveImage] = useState<string | null>(null);
  const [reviewSelectedVariantId, setReviewSelectedVariantId] = useState<string | null>(null);
  const [reviewImageZoom, setReviewImageZoom] = useState(false);

  // Sync active image when reviewedProduct changes
  useEffect(() => {
    if (reviewedProduct) {
      const initialImg =
        reviewedProduct.primaryImageUrl ||
        (reviewedProduct.imageUrls && reviewedProduct.imageUrls[0]) ||
        (reviewedProduct.variants && reviewedProduct.variants[0]?.imageUrl) ||
        null;
      setReviewActiveImage(initialImg);
      setReviewSelectedVariantId(
        (reviewedProduct.variants && reviewedProduct.variants[0]?.id) || null
      );
      setReviewImageZoom(false);
    }
  }, [reviewedProduct?.id]);

  // Delivery zone governance toggle (Zones A to E) with PostgreSQL persistence (enforced at storefront checkout)
  const handleToggleProductZone = async (productId: string, zoneCode: string) => {
    const targetProd = catalogue.find((p) => p.id === productId);
    if (!targetProd) return;
    const prevZones = targetProd.allowedDeliveryZones || ["ZONE_A", "ZONE_B", "ZONE_C", "ZONE_D", "ZONE_E"];
    const exists = prevZones.includes(zoneCode);
    const nextZones = exists ? prevZones.filter((z) => z !== zoneCode) : [...prevZones, zoneCode];

    const updatedProd = { ...targetProd, allowedDeliveryZones: nextZones };
    setCatalogue((prev) => prev.map((p) => (p.id === productId ? updatedProd : p)));
    if (reviewedProduct && reviewedProduct.id === productId) {
      setReviewedProduct(updatedProd);
    }

    try {
      await fetchJson("/api/admin/catalogue", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: productId,
          allowedDeliveryZones: nextZones,
          staffName: currentStaff.name,
        }),
      });
      logAuditAction(
        "ZONE_GOVERNANCE_UPDATE",
        "PRODUCT",
        targetProd.slug || productId,
        `${exists ? "Restricted" : "Allowed"} ${zoneCode} for ${targetProd.name}`
      );
      setActionFeedback({
        type: "success",
        text: `Updated ${targetProd.name}: ${zoneCode} ${exists ? "restricted" : "enabled"} at checkout.`,
      });
    } catch (err) {
      setCatalogue((prev) => prev.map((p) => (p.id === productId ? targetProd : p)));
      if (reviewedProduct && reviewedProduct.id === productId) {
        setReviewedProduct(targetProd);
      }
      setActionFeedback({
        type: "error",
        text: `Failed to persist delivery zone update: ${(err as Error).message}`,
      });
    }
  };

  // Helper to record audit log
  const logAuditAction = (action: string, entityType: string, entityId: string, details: string) => {
    const newEntry: AuditEntry = {
      id: `aud_${Date.now()}`,
      staffName: currentStaff.name,
      action,
      entityType,
      entityId,
      timestamp: new Date().toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }) + " IST",
      details,
    };
    setAuditLogs((prev) => [newEntry, ...prev]);
  };

  // Synchronize with PostgreSQL Backend via Next.js API
  const syncBackendData = async () => {
    setBackendStatus("connecting");
    setBackendError(null);

    const results = await Promise.allSettled([
      fetchJson<{ orders?: AdminOrder[] }>("/api/orders").then((d) => {
        if (Array.isArray(d.orders)) setOrders(d.orders);
      }),
      fetchJson<{ inquiries?: BulkInquiry[] }>("/api/inquiries").then((d) => {
        if (Array.isArray(d.inquiries)) setInquiries(d.inquiries);
      }),
      fetchJson<{ tickets?: SupportTicket[] }>("/api/tickets").then((d) => {
        if (Array.isArray(d.tickets)) setTickets(d.tickets);
      }),
      fetchJson<{ customers?: CustomerProfile[] }>("/api/admin/customers").then((d) => {
        if (Array.isArray(d.customers)) setCustomers(d.customers);
      }),
      fetchJson<{ catalogue?: CatalogueItem[] }>("/api/admin/catalogue").then((d) => {
        if (Array.isArray(d.catalogue)) setCatalogue(d.catalogue);
      }),
      fetchJson<{ items?: InventoryItem[]; movements?: StockMovementRecord[] }>("/api/admin/inventory").then((d) => {
        if (Array.isArray(d.items)) setInventory(d.items);
        if (Array.isArray(d.movements)) setStockMovements(d.movements);
      }),
      fetchJson<{ pincodes?: PincodeEntry[] }>("/api/admin/pincodes").then((d) => {
        if (Array.isArray(d.pincodes)) setPincodes(d.pincodes);
      }),
      fetchJson<{ auditLogs?: AuditEntry[] }>("/api/admin/audit").then((d) => {
        if (Array.isArray(d.auditLogs)) setAuditLogs(d.auditLogs);
      }),
      fetchJson<{
        maintenanceMode?: boolean;
        studioHiatus?: boolean;
        announcementBanner?: string;
        appliedMigrationsCount?: number | null;
        schemaModelsCount?: number | null;
        settings?: Record<string, string>;
      }>("/api/admin/settings").then((d) => {
        if (typeof d.maintenanceMode === "boolean") setMaintenanceMode(d.maintenanceMode);
        if (typeof d.studioHiatus === "boolean") setStudioHiatus(d.studioHiatus);
        if (d.announcementBanner) setAnnouncementBanner(d.announcementBanner);
        if (typeof d.appliedMigrationsCount === "number") {
          setAppliedMigrationsCount(d.appliedMigrationsCount);
        }
        if (typeof d.schemaModelsCount === "number") {
          setSchemaModelsCount(d.schemaModelsCount);
        }
        if (d.settings?.["INVOICE_SELLER_DETAILS"]) {
          try {
            const parsed = JSON.parse(d.settings["INVOICE_SELLER_DETAILS"]);
            setSellerDetails((prev) => ({ ...prev, ...parsed }));
          } catch {}
        }
        if (d.settings?.["INVENTORY_LOCATION_BAYS"]) {
          try {
            const parsedBays = JSON.parse(d.settings["INVENTORY_LOCATION_BAYS"]);
            if (Array.isArray(parsedBays)) setLocationBayPresets(parsedBays);
          } catch {}
        }
        if (d.settings?.["STAFF_DIRECTORY"]) {
          try {
            const parsedStaff = JSON.parse(d.settings["STAFF_DIRECTORY"]);
            if (Array.isArray(parsedStaff) && parsedStaff.length > 0) {
              setStaffDirectory(parsedStaff);
              setCurrentStaff((prev) => parsedStaff.find((s: StaffUser) => s.id === prev.id) || parsedStaff[0]);
            }
          } catch {}
        }
        if (typeof d.settings?.["MAINTENANCE_BYPASS_TOKEN"] === "string") {
          setMaintenanceBypassToken(d.settings["MAINTENANCE_BYPASS_TOKEN"]);
        }
      }),
      fetchJson<{ proposals?: AdminProposal[] }>("/api/quotes").then((d) => {
        if (Array.isArray(d.proposals)) setProposals(d.proposals);
      }),
    ]);

    const failures = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    if (failures.length > 0) {
      setBackendStatus("error");
      setBackendError(
        `${failures.length} backend sync request(s) failed: ${(failures[0].reason as Error)?.message || "Unknown API error"}`
      );
    } else {
      setBackendStatus("connected");
    }
  };

  useEffect(() => {
    if (selectedOrder) {
      setRefundUtrInput(selectedOrder.refund?.reference || "");
    }
  }, [selectedOrder]);

  const handleManualSync = () => {
    setSyncCountdown(60);
    void syncBackendData();
  };

  useEffect(() => {
    void syncBackendData();
    const interval = setInterval(() => {
      setSyncCountdown((prev) => {
        if (prev <= 1) {
          void syncBackendData();
          return 60;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  // Global drag-and-drop shield: prevent browser from navigating away if a user drops a file anywhere
  useEffect(() => {
    const handleDragOver = (e: DragEvent) => e.preventDefault();
    const handleDrop = (e: DragEvent) => e.preventDefault();
    window.addEventListener("dragover", handleDragOver);
    window.addEventListener("drop", handleDrop);
    return () => {
      window.removeEventListener("dragover", handleDragOver);
      window.removeEventListener("drop", handleDrop);
    };
  }, []);

  // Statistics
  const stats = useMemo(() => {
    const grossRevenue = orders.reduce((acc, o) => acc + o.amountPaidRupees, 0);
    const cancelledOrders = orders.filter((o) => o.status === "CANCELLED" || o.status === "REFUNDED");
    const activeOrders = orders.filter((o) => o.status !== "CANCELLED" && o.status !== "REFUNDED");
    const totalRefunded = cancelledOrders.reduce(
      (acc, o) => acc + (o.refund?.amountRupees ?? o.amountPaidRupees),
      0
    );
    const netRevenue = Math.max(0, grossRevenue - totalRefunded);
    const mtoGraceCount = orders.filter(
      (o) =>
        o.mode === "MADE_TO_ORDER" &&
        o.status !== "CANCELLED" &&
        o.status !== "REFUNDED" &&
        (o.status === "GRACE_PERIOD_ACTIVE" || o.status === "CONFIRMED" || o.isGraceActive)
    ).length;
    const readyStockCratingCount = orders.filter(
      (o) =>
        o.mode === "READY_STOCK" &&
        o.status !== "CANCELLED" &&
        o.status !== "REFUNDED" &&
        (o.status === "CONFIRMED" || o.status === "AWAITING_DISPATCH")
    ).length;
    const inProductionCount = orders.filter(
      (o) =>
        o.status !== "CANCELLED" &&
        o.status !== "REFUNDED" &&
        (o.status === "WORKSHOP_CRAFTING" || o.status === "IN_PRODUCTION")
    ).length;
    const openTicketsCount = tickets.filter((t) => t.status === "OPEN" || t.status === "IN_PROGRESS").length;
    const newInquiriesCount = inquiries.filter((i) => i.status === "NEW" || i.status === "IN_REVIEW").length;
    const serviceablePinsCount = pincodes.filter((p) => p.isServiceable).length;

    const activeGraceOrders = orders.filter(
      (o) =>
        o.mode === "MADE_TO_ORDER" &&
        (o.isGraceActive ?? (o.graceDaysRemaining ?? 0) > 0) &&
        o.status !== "CANCELLED" &&
        o.status !== "REFUNDED"
    );
    const activeGraceHoldsCount = activeGraceOrders.length;
    const minGraceDays =
      activeGraceOrders.length > 0
        ? Math.min(...activeGraceOrders.map((o) => o.graceDaysRemaining ?? 0))
        : null;

    return {
      totalRevenue: netRevenue,
      grossRevenue,
      totalRefunded,
      netRevenue,
      cancelledOrdersCount: cancelledOrders.length,
      activeOrdersCount: activeOrders.length,
      mtoGraceCount,
      activeGraceHoldsCount,
      readyStockCratingCount,
      inProductionCount,
      openTicketsCount,
      newInquiriesCount,
      totalOrders: orders.length,
      totalCustomers: customers.length,
      serviceablePinsCount,
      minGraceDays,
    };
  }, [orders, tickets, inquiries, customers, pincodes]);

  // Authority Flags for Overview & Telemetry (6 Workspaces)
  const canViewFinancials =
    isTabPermitted(currentStaff.role, "CONSIGNMENTS") &&
    (currentStaff.role === "SUPER_ADMIN" || currentStaff.role === "COMMERCE_ADMIN");
  const canViewWorkshop = isTabPermitted(currentStaff.role, "CONSIGNMENTS");
  const canViewTickets = isTabPermitted(currentStaff.role, "CLIENT_CONCIERGE");
  const canViewProposals = isTabPermitted(currentStaff.role, "CLIENT_CONCIERGE");
  const canViewDispatch = isTabPermitted(currentStaff.role, "FULFILLMENT");
  const canViewInventory = isTabPermitted(currentStaff.role, "CATALOGUE_INVENTORY");
  const canViewAudit = isTabPermitted(currentStaff.role, "STUDIO_GOVERNANCE");
  const canCreateQuote = isActionPermitted(currentStaff.role, "PROPOSAL_CREATE_REVISE");

  // Commercial & Sales Financial Segregation Telemetry
  const commercialFinancials = useMemo(() => {
    const settledOrders = orders.filter(
      (o) =>
        o.status !== "CANCELLED" &&
        o.status !== "REFUNDED" &&
        (o.balanceDueRupees === 0 || o.isFullyPaid || o.amountPaidRupees >= o.totalAmountRupees)
    );
    const stagedOrders = orders.filter(
      (o) =>
        o.status !== "CANCELLED" &&
        o.status !== "REFUNDED" &&
        o.balanceDueRupees > 0 &&
        o.amountPaidRupees > 0
    );
    const refundPendingOrders = orders.filter(
      (o) =>
        o.status === "CANCELLED" &&
        (!o.refund || (o.refund.status !== "COMPLETED" && o.refund.status !== "PROCESSED"))
    );
    const refundIssuedOrders = orders.filter(
      (o) =>
        (o.status === "CANCELLED" || o.status === "REFUNDED") &&
        o.refund &&
        (o.refund.status === "COMPLETED" || o.refund.status === "PROCESSED" || o.status === "REFUNDED")
    );

    const settledRevenue = settledOrders.reduce((sum, o) => sum + o.amountPaidRupees, 0);
    const advanceCollected = stagedOrders.reduce((sum, o) => sum + o.amountPaidRupees, 0);
    const balancePending = stagedOrders.reduce((sum, o) => sum + o.balanceDueRupees, 0);
    const refundPendingTotal = refundPendingOrders.reduce(
      (sum, o) => sum + (o.refund?.amountRupees ?? o.amountPaidRupees),
      0
    );
    const refundIssuedTotal = refundIssuedOrders.reduce(
      (sum, o) => sum + (o.refund?.amountRupees ?? o.amountPaidRupees),
      0
    );

    const totalCommitted = settledRevenue + advanceCollected + balancePending;

    return {
      settledOrders,
      stagedOrders,
      refundPendingOrders,
      refundIssuedOrders,
      settledRevenue,
      advanceCollected,
      balancePending,
      refundPendingTotal,
      refundIssuedTotal,
      totalCommitted,
    };
  }, [orders]);

  // Urgent Cases / Action Required Telemetry (Honoring User Authority)
  interface UrgentCase {
    id: string;
    category: "GRACE_RELEASE" | "BALANCE_DUE" | "REFUND_PENDING" | "URGENT_TICKET" | "PENDING_QUOTE" | "AWAITING_DISPATCH";
    categoryLabel: string;
    title: string;
    description: string;
    badge: string;
    badgeColor: "amber" | "rose" | "emerald" | "bronze";
    timestamp?: string;
    actionLabel: string;
    onAction: () => void;
  }

  const URGENT_CATEGORIES_CONFIG = [
    {
      id: "GRACE_RELEASE" as const,
      label: "Grace Releases",
      icon: "⏳",
      title: "Made-to-Order 7-Day Grace Releases",
      subtitle: "Orders completing client alteration window, eligible for physical workshop machining release (Day 8)",
    },
    {
      id: "BALANCE_DUE" as const,
      label: "Balance Due",
      icon: "💰",
      title: "Final 75% Balance Collection",
      subtitle: "QC inspection complete; pre-dispatch balance settlement required before courier AWB booking",
    },
    {
      id: "REFUND_PENDING" as const,
      label: "Refund Actions",
      icon: "🔄",
      title: "Cancelled Orders · Refund Processing Required",
      subtitle: "Pre-production cancellations requiring payment refund issuance or bank UTR verification",
    },
    {
      id: "URGENT_TICKET" as const,
      label: "Support Tickets",
      icon: "🎫",
      title: "Priority Client Support Inquiries",
      subtitle: "Urgent tickets, alteration requests, or active client escalations requiring immediate staff response",
    },
    {
      id: "PENDING_QUOTE" as const,
      label: "Quotes & RFQs",
      icon: "📐",
      title: "Bespoke RFQs & Quotation Formulation",
      subtitle: "Custom architectural trade inquiries awaiting proposal pricing and official issuance",
    },
    {
      id: "AWAITING_DISPATCH" as const,
      label: "Dispatch AWB",
      icon: "📦",
      title: "Consignments Awaiting Carrier Booking",
      subtitle: "Packaged pieces awaiting carrier booking and consignment tracking assignment",
    },
  ];

  const allUrgentCases = useMemo<UrgentCase[]>(() => {
    const list: UrgentCase[] = [];

    // 1. MTO Grace Ending Soon (only if role has PRODUCTION tab permission, excluding cancelled/refunded)
    if (canViewWorkshop) {
      orders
        .filter(
          (o) =>
            o.status !== "CANCELLED" &&
            o.status !== "REFUNDED" &&
            o.mode === "MADE_TO_ORDER" &&
            o.isGraceActive &&
            o.graceDaysRemaining !== undefined &&
            o.graceDaysRemaining <= 2
        )
        .forEach((o) => {
          list.push({
            id: `grace-${o.id}`,
            category: "GRACE_RELEASE",
            categoryLabel: "MTO Grace",
            title: `MTO Hold: ${o.orderNumber}`,
            description: `${o.customerName} · ${
              o.graceDaysRemaining === 0
                ? "7-day hold complete, ready for workshop machining release"
                : `${o.graceDaysRemaining} day(s) left in client grace period`
            }`,
            badge: o.graceDaysRemaining === 0 ? "Release Ready" : `${o.graceDaysRemaining}d Left`,
            badgeColor: "amber",
            timestamp: o.placedAt,
            actionLabel: "Inspect Grace Queue →",
            onAction: () => navigateTo("CONSIGNMENTS", "PRODUCTION"),
          });
        });
    }

    // 2. 75% Balance Collection Pending (only if role can view financial/commercial orders, excluding cancelled)
    if (canViewFinancials) {
      orders
        .filter(
          (o) =>
            o.status !== "CANCELLED" &&
            o.status !== "REFUNDED" &&
            (o.status === "PRODUCTION_COMPLETED" || o.status === "QC_INSPECTION") &&
            (o.balanceDueRupees > 0 || !o.isFullyPaid)
        )
        .forEach((o) => {
          list.push({
            id: `bal-${o.id}`,
            category: "BALANCE_DUE",
            categoryLabel: "Payment Due",
            title: `Balance Due: ${o.orderNumber}`,
            description: `${o.customerName} · Final 75% balance of ${formatPrice(
              o.balanceDueRupees
            )} required before dispatch AWB`,
            badge: formatPrice(o.balanceDueRupees),
            badgeColor: "amber",
            timestamp: o.placedAt,
            actionLabel: "Open Order Details →",
            onAction: () => setSelectedOrder(o),
          });
        });
    }

    // 3. Cancelled Orders with Pending Refund (only if role has financial authority)
    if (canViewFinancials) {
      orders
        .filter(
          (o) =>
            o.status === "CANCELLED" &&
            (!o.refund || (o.refund.status !== "COMPLETED" && o.refund.status !== "PROCESSED"))
        )
        .forEach((o) => {
          list.push({
            id: `rfp-${o.id}`,
            category: "REFUND_PENDING",
            categoryLabel: "Refund Action",
            title: `Refund Pending: ${o.orderNumber}`,
            description: `${o.customerName} · Cancelled order with ${formatPrice(
              o.refund?.amountRupees ?? o.amountPaidRupees
            )} awaiting payment settlement / ledger verification`,
            badge: "Refund Due",
            badgeColor: "rose",
            timestamp: o.cancelledAt || o.placedAt,
            actionLabel: "Open Order & Process Refund →",
            onAction: () => setSelectedOrder(o),
          });
        });
    }

    // 4. High-Priority or Alteration Support Tickets (only if role has TICKETS permission)
    if (canViewTickets) {
      tickets
        .filter(
          (t) =>
            t.status !== "RESOLVED" &&
            (t.priority === "URGENT" ||
              t.priority === "HIGH" ||
              t.category === "SPEC_ALTERATION" ||
              t.category === "DAMAGE_REPORT" ||
              t.category === "CANCELLATION")
        )
        .forEach((t) => {
          list.push({
            id: `tkt-${t.id}`,
            category: "URGENT_TICKET",
            categoryLabel: "Support",
            title: `Priority Ticket: ${t.ticketNumber}`,
            description: `${t.customerName} · ${t.subject} (${t.category.replace(/_/g, " ")})`,
            badge: t.priority,
            badgeColor: t.priority === "URGENT" ? "rose" : "amber",
            timestamp: t.createdAt,
            actionLabel: "Open Ticket Thread →",
            onAction: () => {
              setSelectedTicket(t);
              navigateTo("CLIENT_CONCIERGE", "TICKETS");
            },
          });
        });
    }

    // 5. Inbound Bespoke Inquiries & Draft Proposals (only if role has PROPOSALS permission & quote authority)
    if (canViewProposals && canCreateQuote) {
      inquiries
        .filter((i) => i.status === "NEW" || i.status === "IN_REVIEW")
        .forEach((i) => {
          list.push({
            id: `inq-${i.id}`,
            category: "PENDING_QUOTE",
            categoryLabel: "Quote RFQ",
            title: `Bespoke Inquiry: ${i.clientName}`,
            description: `${i.practiceOrStudio || "Private Client"} · Requested: ${
              i.requestedEditions || `${i.quantityUnits} units`
            } (${i.destinationCity})`,
            badge: i.status === "NEW" ? "New RFQ" : "In Review",
            badgeColor: "bronze",
            timestamp: i.submittedAt,
            actionLabel: "Formulate Quote →",
            onAction: () => navigateTo("CLIENT_CONCIERGE", "PROPOSALS"),
          });
        });

      proposals
        .filter((p) => p.status === "DRAFT")
        .forEach((p) => {
          list.push({
            id: `prop-${p.id}`,
            category: "PENDING_QUOTE",
            categoryLabel: "Proposal",
            title: `Draft Proposal: ${p.quoteNumber}`,
            description: `${p.customerName} · Pending review & official issuance`,
            badge: "Draft",
            badgeColor: "bronze",
            timestamp: p.expiresAt,
            actionLabel: "Review & Issue →",
            onAction: () => navigateTo("CLIENT_CONCIERGE", "PROPOSALS"),
          });
        });
    }

    // 6. Ready for Dispatch (Packaged & awaiting courier booking, only if DISPATCH permitted, excluding cancelled)
    if (canViewDispatch) {
      orders
        .filter(
          (o) =>
            o.status !== "CANCELLED" &&
            o.status !== "REFUNDED" &&
            o.status === "AWAITING_DISPATCH" &&
            !o.awbNumber
        )
        .forEach((o) => {
          list.push({
            id: `dsp-${o.id}`,
            category: "AWAITING_DISPATCH",
            categoryLabel: "Fulfilment",
            title: `Ready for AWB: ${o.orderNumber}`,
            description: `${o.customerName} · ${o.city}, ${o.state} · Paid & QC approved, awaiting consignment booking`,
            badge: "Ready to Ship",
            badgeColor: "emerald",
            timestamp: o.placedAt,
            actionLabel: "Assign Carrier & AWB →",
            onAction: () => navigateTo("FULFILLMENT", "DISPATCH"),
          });
        });
    }

    return list;
  }, [orders, tickets, inquiries, proposals, canViewWorkshop, canViewFinancials, canViewTickets, canViewProposals, canViewDispatch, canCreateQuote]);

  const filteredUrgentCases = useMemo(() => {
    if (urgentCategoryFilter === "ALL") return allUrgentCases;
    return allUrgentCases.filter((c) => c.category === urgentCategoryFilter);
  }, [allUrgentCases, urgentCategoryFilter]);

  const groupedUrgentCases = useMemo(() => {
    return URGENT_CATEGORIES_CONFIG.map((catConfig) => {
      const items = filteredUrgentCases.filter((c) => c.category === catConfig.id);
      return {
        ...catConfig,
        items,
      };
    }).filter((group) => group.items.length > 0);
  }, [filteredUrgentCases]);

  // Overview Audit Log Category Filtering
  const filteredOverviewAuditLogs = useMemo(() => {
    let list = auditLogs;
    if (overviewAuditCategory !== "ALL") {
      list = list.filter((log) => {
        const cat = overviewAuditCategory;
        const eType = (log.entityType || "").toLowerCase();
        const act = (log.action || "").toUpperCase();
        if (cat === "ORDERS") return eType.includes("order") || act.includes("ORDER") || act.includes("REFUND") || act.includes("PRODUCTION");
        if (cat === "LOGISTICS") return act.includes("AWB") || act.includes("CARRIER") || act.includes("DISPATCH");
        if (cat === "SUPPORT") return eType.includes("ticket") || act.includes("TICKET");
        if (cat === "PROPOSALS") return eType.includes("proposal") || act.includes("PROPOSAL") || act.includes("QUOTE");
        if (cat === "SYSTEM") return eType.includes("setting") || act.includes("SETTING") || act.includes("SYSTEM") || eType.includes("system");
        return true;
      });
    }
    const q = overviewAuditSearch.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (log) =>
          log.staffName.toLowerCase().includes(q) ||
          log.action.toLowerCase().includes(q) ||
          log.details.toLowerCase().includes(q) ||
          log.entityId.toLowerCase().includes(q)
      );
    }
    return list;
  }, [auditLogs, overviewAuditCategory, overviewAuditSearch]);

  // Audit Category Counts for Overview
  const auditCategoryCounts = useMemo(() => {
    let ordersCount = 0;
    let logisticsCount = 0;
    let supportCount = 0;
    let quoteCount = 0;
    let systemCount = 0;

    auditLogs.forEach((log) => {
      const eType = (log.entityType || "").toLowerCase();
      const act = (log.action || "").toUpperCase();
      if (eType.includes("order") || act.includes("ORDER") || act.includes("REFUND") || act.includes("PRODUCTION")) ordersCount++;
      if (act.includes("AWB") || act.includes("CARRIER") || act.includes("DISPATCH")) logisticsCount++;
      if (eType.includes("ticket") || act.includes("TICKET")) supportCount++;
      if (eType.includes("proposal") || act.includes("PROPOSAL") || act.includes("QUOTE")) quoteCount++;
      if (eType.includes("setting") || act.includes("SETTING") || act.includes("SYSTEM") || eType.includes("system")) systemCount++;
    });

    return { ordersCount, logisticsCount, supportCount, quoteCount, systemCount };
  }, [auditLogs]);

  // Filtered Commercial Orders by Financial Ledger Status
  const filteredCommercialOrders = useMemo(() => {
    if (commercialLedgerFilter === "SETTLED") return commercialFinancials.settledOrders;
    if (commercialLedgerFilter === "STAGED") return commercialFinancials.stagedOrders;
    if (commercialLedgerFilter === "REFUND_PENDING") return commercialFinancials.refundPendingOrders;
    if (commercialLedgerFilter === "REFUND_ISSUED") return commercialFinancials.refundIssuedOrders;
    return orders;
  }, [orders, commercialLedgerFilter, commercialFinancials]);

  // Filtered Orders
  const filteredOrders = useMemo(() => {
    return orders.filter((order) => {
      const matchesMode = modeFilter === "ALL" || order.mode === modeFilter;
      let matchesStatus = true;
      if (statusFilter === "ALL") {
        matchesStatus = true;
      } else if (statusFilter === "CONFIRMED" || statusFilter === "GRACE") {
        matchesStatus = order.status === "CONFIRMED" || order.status === "GRACE_PERIOD_ACTIVE";
      } else if (statusFilter === "IN_PRODUCTION") {
        matchesStatus = order.status === "IN_PRODUCTION" || order.status === "WORKSHOP_CRAFTING";
      } else if (statusFilter === "CANCELLED") {
        matchesStatus = order.status === "CANCELLED" || order.status === "REFUNDED";
      } else {
        matchesStatus = order.status === statusFilter;
      }

      const query = orderSearch.toLowerCase().trim();
      const matchesSearch =
        !query ||
        order.orderNumber.toLowerCase().includes(query) ||
        order.customerName.toLowerCase().includes(query) ||
        order.email.toLowerCase().includes(query) ||
        order.city.toLowerCase().includes(query) ||
        order.phone.includes(query) ||
        (order.quoteNumber && order.quoteNumber.toLowerCase().includes(query)) ||
        order.pincode.includes(query);

      return matchesMode && matchesStatus && matchesSearch;
    });
  }, [orders, modeFilter, statusFilter, orderSearch]);

  // Orders & Production KPIs
  const ordersKpis = useMemo(() => {
    const activeOrders = orders.filter((o) => o.status !== "CANCELLED" && o.status !== "REFUNDED");
    const activePipelineValue = activeOrders.reduce((sum, o) => sum + o.totalAmountRupees, 0);
    const balanceReceivable = activeOrders.reduce((sum, o) => sum + o.balanceDueRupees, 0);
    const settledRevenue = activeOrders.reduce((sum, o) => sum + o.amountPaidRupees, 0);

    return {
      activeOrdersCount: activeOrders.length,
      activePipelineValue,
      balanceReceivable,
      settledRevenue,
    };
  }, [orders]);

  // Orders & Production Donut Chart Data
  const ordersDonutData = useMemo(() => {
    if (ordersDonutView === "STATUS") {
      const slices = [
        { id: "GRACE", label: "Grace Hold (MTO)", count: stats.mtoGraceCount, color: palette.camel, statusKey: "CONFIRMED" },
        { id: "CRATING", label: "Crating Prep (Ready Stock)", count: stats.readyStockCratingCount, color: palette.slate, statusKey: "CONFIRMED" },
        { id: "CRAFTING", label: "In Crafting", count: stats.inProductionCount, color: palette.sand, statusKey: "IN_PRODUCTION" },
        { id: "QC", label: "QC Completed", count: orders.filter((o) => o.status === "PRODUCTION_COMPLETED").length, color: palette.mint, statusKey: "PRODUCTION_COMPLETED" },
        { id: "READY_AWB", label: "Ready for AWB", count: orders.filter((o) => o.status === "AWAITING_DISPATCH").length, color: palette.sky, statusKey: "AWAITING_DISPATCH" },
        { id: "TRANSIT", label: "In Transit", count: orders.filter((o) => o.status === "DISPATCHED").length, color: palette.midnight, statusKey: "DISPATCHED" },
        { id: "DELIVERED", label: "Delivered", count: orders.filter((o) => o.status === "DELIVERED").length, color: palette.emerald, statusKey: "DELIVERED" },
        { id: "CANCELLED", label: "Cancelled / Refunded", count: stats.cancelledOrdersCount, color: palette.rose, statusKey: "CANCELLED" },
      ].filter((s) => s.count > 0);

      const totalCount = slices.reduce((acc, s) => acc + s.count, 0) || 1;
      return {
        slices: slices.map((s) => ({
          ...s,
          pct: Math.round((s.count / totalCount) * 100),
        })),
        totalCount,
        title: "Lifecycle Gate Proportions",
        centerNumber: totalCount,
        centerLabel: "Total Orders",
      };
    } else {
      const rsCount = orders.filter((o) => o.mode === "READY_STOCK" && o.status !== "CANCELLED" && o.status !== "REFUNDED").length;
      const mtoStagedCount = orders.filter((o) => o.mode === "MADE_TO_ORDER" && o.balanceDueRupees > 0 && o.status !== "CANCELLED" && o.status !== "REFUNDED").length;
      const mtoSettledCount = orders.filter((o) => o.mode === "MADE_TO_ORDER" && o.balanceDueRupees <= 0 && o.status !== "CANCELLED" && o.status !== "REFUNDED").length;
      const cancelledCount = stats.cancelledOrdersCount;

      const slices = [
        { id: "RS", label: "Ready Stock (100% Settled)", count: rsCount, color: palette.slate, modeKey: "READY_STOCK" as const },
        { id: "MTO_STAGED", label: "MTO (25% Adv / 75% Due)", count: mtoStagedCount, color: palette.camel, modeKey: "MADE_TO_ORDER" as const },
        { id: "MTO_SETTLED", label: "MTO (100% Settled)", count: mtoSettledCount, color: palette.midnight, modeKey: "MADE_TO_ORDER" as const },
        { id: "CANCELLED", label: "Cancelled & Refunded", count: cancelledCount, color: palette.rose, statusKey: "CANCELLED" },
      ].filter((s) => s.count > 0);

      const totalCount = slices.reduce((acc, s) => acc + s.count, 0) || 1;
      return {
        slices: slices.map((s) => ({
          ...s,
          pct: Math.round((s.count / totalCount) * 100),
        })),
        totalCount,
        title: "Mode & Settlement Breakdown",
        centerNumber: totalCount,
        centerLabel: "Total Orders",
      };
    }
  }, [orders, ordersDonutView, stats, palette]);

  // Filtered Support Tickets
  const filteredTickets = useMemo(() => {
    return tickets.filter((t) => {
      const matchesStatus = ticketStatusFilter === "ALL" || t.status === ticketStatusFilter;
      const matchesPriority = ticketPriorityFilter === "ALL" || t.priority === ticketPriorityFilter;
      const matchesCategory = ticketCategoryFilter === "ALL" || t.category === ticketCategoryFilter;
      const q = ticketSearchQuery.trim().toLowerCase();
      const matchesSearch =
        !q ||
        t.ticketNumber.toLowerCase().includes(q) ||
        t.customerName.toLowerCase().includes(q) ||
        t.email.toLowerCase().includes(q) ||
        t.phone.toLowerCase().includes(q) ||
        (t.orderNumber && t.orderNumber.toLowerCase().includes(q)) ||
        t.subject.toLowerCase().includes(q);

      return matchesStatus && matchesPriority && matchesCategory && matchesSearch;
    });
  }, [tickets, ticketStatusFilter, ticketPriorityFilter, ticketCategoryFilter, ticketSearchQuery]);

  // Support Tickets Metrics & Donut Telemetry
  const ticketsKpis = useMemo(() => {
    const total = tickets.length;
    const openCount = tickets.filter((t) => t.status === "OPEN").length;
    const inProgressCount = tickets.filter((t) => t.status === "IN_PROGRESS").length;
    const resolvedCount = tickets.filter((t) => t.status === "RESOLVED").length;
    const highUrgentCount = tickets.filter((t) => t.priority === "URGENT" || t.priority === "HIGH").length;

    return {
      total,
      openCount,
      inProgressCount,
      resolvedCount,
      highUrgentCount,
    };
  }, [tickets]);

  const ticketDonutData = useMemo(() => {
    if (ticketDonutView === "STATUS") {
      const openCount = tickets.filter((t) => t.status === "OPEN").length;
      const inProgCount = tickets.filter((t) => t.status === "IN_PROGRESS").length;
      const resCount = tickets.filter((t) => t.status === "RESOLVED").length;
      const sum = openCount + inProgCount + resCount;

      const slices = [
        { id: "OPEN", label: "Open (Awaiting Reply)", count: openCount, color: palette.rose },
        { id: "IN_PROGRESS", label: "In Progress", count: inProgCount, color: palette.camel },
        { id: "RESOLVED", label: "Resolved", count: resCount, color: palette.emerald },
      ].map((s) => ({
        ...s,
        pct: sum > 0 ? Math.round((s.count / sum) * 100) : 0,
      }));

      return {
        slices,
        title: "Ticket Status Distribution",
        centerNumber: sum,
        centerLabel: "Active Tickets",
      };
    } else {
      const categories: Record<string, { label: string; color: string; count: number }> = {
        ORDER_INQUIRY: { label: "Order Inquiry", color: palette.slate, count: 0 },
        SPEC_ALTERATION: { label: "Spec Alteration", color: palette.camel, count: 0 },
        DELIVERY_SCHEDULE: { label: "Delivery Schedule", color: palette.sky, count: 0 },
        DAMAGE_REPORT: { label: "Damage Report", color: palette.rose, count: 0 },
        CANCELLATION: { label: "Cancellation & Refund", color: palette.amber, count: 0 },
        GENERAL_ASSISTANCE: { label: "General Assistance", color: palette.midnight, count: 0 },
      };

      tickets.forEach((t) => {
        if (categories[t.category]) {
          categories[t.category].count += 1;
        } else {
          categories.GENERAL_ASSISTANCE.count += 1;
        }
      });

      const sum = Object.values(categories).reduce((acc, c) => acc + c.count, 0);

      const slices = Object.entries(categories).map(([id, cat]) => ({
        id,
        label: cat.label,
        count: cat.count,
        color: cat.color,
        pct: sum > 0 ? Math.round((cat.count / sum) * 100) : 0,
      }));

      return {
        slices,
        title: "Ticket Category Breakdown",
        centerNumber: sum,
        centerLabel: "Concierge Cases",
      };
    }
  }, [tickets, ticketDonutView, palette]);

  // Filtered Operational Audit Trail
  const filteredAuditLogs = useMemo(() => {
    return auditLogs.filter((log) => {
      if (auditStaffFilter !== "ALL" && log.staffName !== auditStaffFilter) return false;
      if (auditActionFilter !== "ALL" && log.action !== auditActionFilter) return false;
      if (auditSearchQuery.trim()) {
        const q = auditSearchQuery.toLowerCase();
        const matchesText =
          log.details.toLowerCase().includes(q) ||
          log.entityId.toLowerCase().includes(q) ||
          log.entityType.toLowerCase().includes(q) ||
          log.action.toLowerCase().includes(q) ||
          log.staffName.toLowerCase().includes(q);
        if (!matchesText) return false;
      }
      return true;
    });
  }, [auditLogs, auditStaffFilter, auditActionFilter, auditSearchQuery]);

  const auditKpis = useMemo(() => {
    const total = auditLogs.length;
    const uniqueActors = new Set(auditLogs.map((l) => l.staffName)).size;
    const todayStr = new Date().toLocaleDateString("en-IN", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
    const loggedToday = auditLogs.filter((l) => l.timestamp.includes(todayStr)).length;
    const sensitiveActions = auditLogs.filter((l) =>
      /STATUS|REFUND|AWB|PAYMENT|HIATUS|MAINTENANCE|PUBLISH|DISPATCH/i.test(l.action)
    ).length;

    return {
      total,
      uniqueActors,
      loggedToday,
      sensitiveActions,
    };
  }, [auditLogs]);

  const auditUniqueActions = useMemo(() => {
    return Array.from(new Set(auditLogs.map((l) => l.action))).sort();
  }, [auditLogs]);

  const auditUniqueStaff = useMemo(() => {
    return Array.from(new Set(auditLogs.map((l) => l.staffName))).sort();
  }, [auditLogs]);

  // Standalone Inventory Memos & Telemetry
  const filteredInventory = useMemo(() => {
    return inventory.filter((item) => {
      if (inventoryCategoryFilter !== "ALL" && item.category !== inventoryCategoryFilter) return false;
      if (inventoryStockFilter === "LOW_STOCK" && (item.availableStock > item.lowStockThreshold || item.availableStock <= 0)) return false;
      if (inventoryStockFilter === "OUT_OF_STOCK" && item.availableStock > 0) return false;
      if (inventoryStockFilter === "HEALTHY" && item.availableStock <= item.lowStockThreshold) return false;
      if (inventorySearch.trim()) {
        const q = inventorySearch.toLowerCase();
        const matches =
          item.productName.toLowerCase().includes(q) ||
          item.sku.toLowerCase().includes(q) ||
          item.finishName.toLowerCase().includes(q) ||
          item.warehouseLocation.toLowerCase().includes(q);
        if (!matches) return false;
      }
      return true;
    });
  }, [inventory, inventoryCategoryFilter, inventoryStockFilter, inventorySearch]);

  const inventoryKpis = useMemo(() => {
    const totalUnits = inventory.reduce((acc, curr) => acc + curr.onHandStock, 0);
    const totalReserved = inventory.reduce((acc, curr) => acc + curr.reservedStock, 0);
    const totalAvailable = inventory.reduce((acc, curr) => acc + curr.availableStock, 0);
    const lowStockCount = inventory.filter((i) => i.availableStock <= i.lowStockThreshold && i.availableStock > 0).length;
    const outOfStockCount = inventory.filter((i) => i.availableStock <= 0).length;
    const totalValuation = inventory.reduce((acc, curr) => acc + curr.onHandStock * curr.priceRupees, 0);
    return {
      totalUnits,
      totalReserved,
      totalAvailable,
      lowStockCount,
      outOfStockCount,
      totalValuation,
      skuCount: inventory.length,
    };
  }, [inventory]);

  const inventoryDonutData = useMemo(() => {
    if (inventoryDonutView === "STATUS") {
      if (inventoryDonutMetric === "SKUS") {
        let healthy = 0;
        let low = 0;
        let out = 0;
        inventory.forEach((i) => {
          if (i.availableStock <= 0) out += 1;
          else if (i.availableStock <= i.lowStockThreshold) low += 1;
          else healthy += 1;
        });
        const sum = healthy + low + out;
        return {
          total: sum,
          metricLabel: "SKUs",
          slices: [
            { label: "Healthy Stock", count: healthy, color: palette.emerald, percent: sum > 0 ? (healthy / sum) * 100 : 0, filterValue: "HEALTHY" },
            { label: "Low Stock Alert", count: low, color: palette.amber, percent: sum > 0 ? (low / sum) * 100 : 0, filterValue: "LOW_STOCK" },
            { label: "Depleted / Made-to-Order", count: out, color: palette.rose, percent: sum > 0 ? (out / sum) * 100 : 0, filterValue: "OUT_OF_STOCK" },
          ],
        };
      } else {
        // By Units
        let healthyUnits = 0;
        let lowUnits = 0;
        let reservedUnits = 0;
        inventory.forEach((i) => {
          reservedUnits += i.reservedStock;
          if (i.availableStock > i.lowStockThreshold) healthyUnits += i.availableStock;
          else if (i.availableStock > 0) lowUnits += i.availableStock;
        });
        const sum = healthyUnits + lowUnits + reservedUnits;
        return {
          total: sum,
          metricLabel: "Units",
          slices: [
            { label: "Healthy Units (ATS)", count: healthyUnits, color: palette.emerald, percent: sum > 0 ? (healthyUnits / sum) * 100 : 0, filterValue: "HEALTHY" },
            { label: "Low Stock Units", count: lowUnits, color: palette.amber, percent: sum > 0 ? (lowUnits / sum) * 100 : 0, filterValue: "LOW_STOCK" },
            { label: "Committed / Reserved", count: reservedUnits, color: palette.slate, percent: sum > 0 ? (reservedUnits / sum) * 100 : 0, filterValue: "ALL" },
          ],
        };
      }
    } else {
      // Category View
      const isUnits = inventoryDonutMetric === "UNITS";
      const catMap: Record<string, { units: number; skus: number }> = {};
      inventory.forEach((i) => {
        if (!catMap[i.category]) catMap[i.category] = { units: 0, skus: 0 };
        catMap[i.category].units += i.onHandStock;
        catMap[i.category].skus += 1;
      });
      const sum = Object.values(catMap).reduce((acc, curr) => acc + (isUnits ? curr.units : curr.skus), 0);
      const catPalette = [palette.midnight, palette.slate, palette.camel, palette.sand, palette.sky, palette.emerald];
      const slices = Object.entries(catMap).map(([cat, counts], idx) => {
        const val = isUnits ? counts.units : counts.skus;
        return {
          label: cat,
          count: val,
          subLabel: isUnits ? `${counts.skus} SKUs` : `${counts.units} Units`,
          color: catPalette[idx % catPalette.length],
          percent: sum > 0 ? (val / sum) * 100 : 0,
          filterValue: cat,
        };
      });
      return { total: sum, metricLabel: isUnits ? "Units" : "SKUs", slices };
    }
  }, [inventory, inventoryDonutView, inventoryDonutMetric, palette]);

  // Statutory Indian GST Rule 53 Credit Note derivation
  const deriveCreditNoteNumber = (orderNumber: string, date?: string | Date): string => {
    const d = date ? new Date(date) : new Date();
    const year = isNaN(d.getFullYear()) ? new Date().getFullYear() : d.getFullYear();
    const digits = orderNumber.replace(/\D/g, "");
    const suffix = digits.slice(-4) || orderNumber;
    return `TAV-CN-${year}-${suffix}`;
  };

  const getStorefrontUrl = (path: string) => {
    const origin =
      typeof window !== "undefined" && window.location.port === "3002"
        ? `${window.location.protocol}//${window.location.hostname}:3001`
        : typeof window !== "undefined"
        ? window.location.origin
        : "http://192.168.1.100:3001";
    return `${origin}${path.startsWith("/") ? path : `/${path}`}`;
  };

  const getStorefrontBalanceLink = (orderNumber: string) => {
    return getStorefrontUrl(`/track?orderId=${encodeURIComponent(orderNumber)}`);
  };

  const handleCopyBalanceLink = async (order: AdminOrder) => {
    const link = getStorefrontBalanceLink(order.orderNumber);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(link);
      }
    } catch {
      // Clipboard API requires HTTPS or user focus; feedback banner still shows exact URL
    }
    setCopiedLinkOrderId(order.id);
    setActionFeedback({
      type: "success",
      text: `Copied Balance Payment URL for ${order.orderNumber}: ${link}`,
    });
    setTimeout(() => {
      setCopiedLinkOrderId((prev) => (prev === order.id ? null : prev));
    }, 4000);
  };

  // Filtered Proposals (TAV-07)
  const filteredProposals = useMemo(() => {
    const now = Date.now();
    return proposals.filter((p) => {
      const isCancelled =
        p.status === "SUPERSEDED" ||
        p.linkedOrderStatus === "CANCELLED" ||
        p.linkedOrderStatus === "REFUNDED";
      const isAccepted = p.status === "ACCEPTED" && !isCancelled;
      const expiresMs = p.expiresAt ? new Date(p.expiresAt).getTime() : 0;
      const isExpired = p.status === "EXPIRED" || (!isAccepted && !isCancelled && expiresMs > 0 && expiresMs < now);
      const isActive = !isAccepted && !isExpired && !isCancelled;

      if (proposalStatusFilter === "ACTIVE" && !isActive) return false;
      if (proposalStatusFilter === "ACCEPTED" && !isAccepted) return false;
      if (proposalStatusFilter === "CANCELLED" && !isCancelled) return false;
      if (proposalStatusFilter === "EXPIRED" && !isExpired) return false;

      if (!proposalSearchQuery.trim()) return true;
      const q = proposalSearchQuery.trim().toLowerCase();
      const latestVer = p.versions?.[0];
      const specs = (p.projectSpecifications || latestVer?.specifications || "").toLowerCase();

      return (
        p.quoteNumber.toLowerCase().includes(q) ||
        p.customerName.toLowerCase().includes(q) ||
        p.customerEmail.toLowerCase().includes(q) ||
        (p.customerPhone && p.customerPhone.toLowerCase().includes(q)) ||
        (p.deliveryPincode && p.deliveryPincode.includes(q)) ||
        (p.linkedOrderNumber && p.linkedOrderNumber.toLowerCase().includes(q)) ||
        specs.includes(q)
      );
    });
  }, [proposals, proposalStatusFilter, proposalSearchQuery]);

  // Filtered Inquiries (TAV-07)
  const filteredInquiries = useMemo(() => {
    return inquiries.filter((inq) => {
      if (inquiryStatusFilter === "NEW" && inq.status !== "NEW" && inq.status !== "IN_REVIEW") return false;
      if (inquiryStatusFilter === "QUOTE_ISSUED" && inq.status !== "QUOTE_ISSUED") return false;
      if (inquiryStatusFilter === "ORDER_CONFIRMED" && inq.status !== "ORDER_CONFIRMED") return false;
      if (inquiryStatusFilter === "ORDER_CANCELLED" && inq.status !== "ORDER_CANCELLED") return false;

      if (!proposalSearchQuery.trim()) return true;
      const q = proposalSearchQuery.trim().toLowerCase();
      const inqNum = (inq.inquiryNumber || inq.id).toLowerCase();
      const client = (inq.clientName || "").toLowerCase();
      const studio = (inq.practiceOrStudio || "").toLowerCase();
      const email = (inq.email || "").toLowerCase();
      const phone = (inq.phone || "").toLowerCase();
      const city = (inq.destinationCity || "").toLowerCase();
      const pin = inq.destinationPincode || "";
      const editions = (inq.requestedEditions || "").toLowerCase();
      const specs = (inq.specifications || "").toLowerCase();
      const quote = (inq.quoteNumber || "").toLowerCase();
      const order = (inq.orderNumber || "").toLowerCase();

      return (
        inqNum.includes(q) ||
        client.includes(q) ||
        studio.includes(q) ||
        email.includes(q) ||
        phone.includes(q) ||
        city.includes(q) ||
        pin.includes(q) ||
        editions.includes(q) ||
        specs.includes(q) ||
        quote.includes(q) ||
        order.includes(q)
      );
    });
  }, [inquiries, inquiryStatusFilter, proposalSearchQuery]);

  // Inquiries & Proposals KPIs
  const proposalsKpis = useMemo(() => {
    const now = Date.now();
    let activePipelineValue = 0;
    let activeCount = 0;
    let activeAcceptedValue = 0;
    let activeAcceptedCount = 0;
    let cancelledCount = 0;
    let cancelledValue = 0;
    let expiredCount = 0;
    let nearingExpiryCount = 0;

    proposals.forEach((p) => {
      const latestVer = p.versions?.[0];
      const amount = latestVer ? Number(latestVer.quotedAmount) || 0 : 0;
      const isCancelled =
        p.status === "SUPERSEDED" ||
        p.linkedOrderStatus === "CANCELLED" ||
        p.linkedOrderStatus === "REFUNDED";
      const isAccepted = p.status === "ACCEPTED" && !isCancelled;
      const expiresMs = p.expiresAt ? new Date(p.expiresAt).getTime() : 0;
      const isExpired = p.status === "EXPIRED" || (!isAccepted && !isCancelled && expiresMs > 0 && expiresMs < now);
      const daysLeft = expiresMs > 0 ? Math.ceil((expiresMs - now) / (1000 * 60 * 60 * 24)) : 30;

      if (isCancelled) {
        cancelledCount++;
        cancelledValue += amount;
      } else if (isAccepted) {
        activeAcceptedCount++;
        activeAcceptedValue += amount;
      } else if (isExpired) {
        expiredCount++;
      } else {
        activeCount++;
        activePipelineValue += amount;
        if (daysLeft <= 7 && daysLeft > 0) {
          nearingExpiryCount++;
        }
      }
    });

    const totalActiveOrClosed = activeAcceptedCount + activeCount + expiredCount + cancelledCount;
    const acceptanceRate =
      totalActiveOrClosed > 0
        ? Math.round((activeAcceptedCount / totalActiveOrClosed) * 100)
        : 0;

    const newInquiriesCount = inquiries.filter(
      (i) => i.status === "NEW" || i.status === "IN_REVIEW"
    ).length;
    const quoteIssuedInquiriesCount = inquiries.filter(
      (i) => i.status === "QUOTE_ISSUED"
    ).length;
    const convertedInquiriesCount = inquiries.filter(
      (i) => i.status === "ORDER_CONFIRMED"
    ).length;
    const cancelledInquiriesCount = inquiries.filter(
      (i) => i.status === "ORDER_CANCELLED"
    ).length;

    return {
      activePipelineValue,
      activeCount,
      activeAcceptedValue,
      activeAcceptedCount,
      cancelledCount,
      cancelledValue,
      expiredCount,
      nearingExpiryCount,
      acceptanceRate,
      newInquiriesCount,
      quoteIssuedInquiriesCount,
      convertedInquiriesCount,
      cancelledInquiriesCount,
      totalInquiriesCount: inquiries.length,
      totalProposalsCount: proposals.length,
    };
  }, [proposals, inquiries]);

  // Proposals & Inquiries Donut Data (100% mathematically consistent)
  const proposalsDonutData = useMemo(() => {
    if (proposalsDonutView === "PIPELINE") {
      // Deduplicated Commercial Opportunity Funnel
      const newInquiries = proposalsKpis.newInquiriesCount;
      const activeOffers = proposalsKpis.activeCount;
      const activeConverted = proposalsKpis.activeAcceptedCount + proposalsKpis.convertedInquiriesCount;
      const cancelledDeals = Math.max(proposalsKpis.cancelledCount, proposalsKpis.cancelledInquiriesCount);
      const expiredOffers = proposalsKpis.expiredCount;

      const slices = [
        { id: "NEW_INQUIRIES", label: "Unquoted Briefs", count: newInquiries, color: palette.camel, segment: "INQUIRIES" as const, inqStatus: "NEW" as const },
        { id: "ACTIVE_OFFERS", label: "Active 30-Day Offers", count: activeOffers, color: palette.sand, segment: "PROPOSALS" as const, propStatus: "ACTIVE" as const },
        { id: "ACTIVE_CONVERTED", label: "Active in Production", count: activeConverted, color: palette.emerald, segment: "PROPOSALS" as const, propStatus: "ACCEPTED" as const },
        { id: "CANCELLED", label: "Cancelled & Refunded", count: cancelledDeals, color: palette.rose, segment: "ALL" as const, propStatus: "CANCELLED" as const, inqStatus: "ORDER_CANCELLED" as const },
        { id: "EXPIRED", label: "Expired Offers", count: expiredOffers, color: palette.slate, segment: "PROPOSALS" as const, propStatus: "EXPIRED" as const },
      ].filter((s) => s.count > 0);

      const totalCount = slices.reduce((acc, s) => acc + s.count, 0) || 1;
      return {
        slices: slices.map((s) => ({
          ...s,
          pct: Math.round((s.count / totalCount) * 100),
        })),
        totalCount,
        title: "Commercial Opportunity Funnel",
        centerNumber: totalCount,
        centerLabel: "Pipeline Deals",
      };
    } else if (proposalsDonutView === "STATUS") {
      // 30-Day Quotations Status specifically
      const activeCount = proposalsKpis.activeCount;
      const activeAccepted = proposalsKpis.activeAcceptedCount;
      const cancelledCount = proposalsKpis.cancelledCount;
      const expiredCount = proposalsKpis.expiredCount;

      const slices = [
        { id: "ACTIVE", label: "Active 30-Day Guarantee", count: activeCount, color: palette.camel, propStatus: "ACTIVE" as const },
        { id: "ACCEPTED", label: "Accepted & in Production", count: activeAccepted, color: palette.emerald, propStatus: "ACCEPTED" as const },
        { id: "CANCELLED", label: "Cancelled Post-Acceptance", count: cancelledCount, color: palette.rose, propStatus: "CANCELLED" as const },
        { id: "EXPIRED", label: "Offer Expired", count: expiredCount, color: palette.slate, propStatus: "EXPIRED" as const },
      ].filter((s) => s.count > 0);

      const totalCount = slices.reduce((acc, s) => acc + s.count, 0) || 1;
      return {
        slices: slices.map((s) => ({
          ...s,
          pct: Math.round((s.count / totalCount) * 100),
        })),
        totalCount,
        title: "Quotation Commitment Status",
        centerNumber: totalCount,
        centerLabel: "Proposals",
      };
    } else {
      // Inquiries Intake Status specifically
      const newCount = proposalsKpis.newInquiriesCount;
      const quotedCount = proposalsKpis.quoteIssuedInquiriesCount;
      const confirmedCount = proposalsKpis.convertedInquiriesCount;
      const cancelledInq = proposalsKpis.cancelledInquiriesCount;

      const slices = [
        { id: "NEW", label: "New Briefs (Unquoted)", count: newCount, color: palette.camel, inqStatus: "NEW" as const },
        { id: "QUOTE_ISSUED", label: "Proposal Formulated", count: quotedCount, color: palette.sky, inqStatus: "QUOTE_ISSUED" as const },
        { id: "CONFIRMED", label: "Converted to Order", count: confirmedCount, color: palette.emerald, inqStatus: "ORDER_CONFIRMED" as const },
        { id: "CANCELLED", label: "Order Cancelled", count: cancelledInq, color: palette.rose, inqStatus: "ORDER_CANCELLED" as const },
      ].filter((s) => s.count > 0);

      const totalCount = slices.reduce((acc, s) => acc + s.count, 0) || 1;
      return {
        slices: slices.map((s) => ({
          ...s,
          pct: Math.round((s.count / totalCount) * 100),
        })),
        totalCount,
        title: "Architectural Inquiry Intake",
        centerNumber: totalCount,
        centerLabel: "Inquiries",
      };
    }
  }, [proposalsDonutView, proposalsKpis, palette]);

  // Client Directory & Profiles KPIs
  const customersKpis = useMemo(() => {
    const totalCount = customers.length;
    const totalLifetimeSpend = customers.reduce((sum, c) => sum + (c.lifetimeSpendRupees || 0), 0);
    const activePatrons = customers.filter((c) => (c.totalOrders || 0) > 0);
    const repeatPatrons = customers.filter((c) => (c.totalOrders || 0) >= 2);
    const repeatRate = activePatrons.length > 0 ? Math.round((repeatPatrons.length / activePatrons.length) * 100) : 0;
    const gstinCount = customers.filter((c) => Boolean(c.gstin)).length;
    const prospectsCount = customers.filter((c) => (c.totalOrders || 0) === 0).length;
    const highValueCount = customers.filter((c) => (c.lifetimeSpendRupees || 0) >= tierThresholds.enterpriseRupees).length;
    const primeCount = customers.filter(
      (c) => (c.lifetimeSpendRupees || 0) >= tierThresholds.primeRupees && (c.lifetimeSpendRupees || 0) < tierThresholds.enterpriseRupees
    ).length;
    const totalOrdersCount = customers.reduce((sum, c) => sum + (c.totalOrders || 0), 0);
    const avgOrderValue = totalOrdersCount > 0 ? Math.round(totalLifetimeSpend / totalOrdersCount) : 0;

    return {
      totalCount,
      totalLifetimeSpend,
      activePatronsCount: activePatrons.length,
      repeatPatronsCount: repeatPatrons.length,
      repeatRate,
      gstinCount,
      prospectsCount,
      highValueCount,
      primeCount,
      totalOrdersCount,
      avgOrderValue,
    };
  }, [customers, tierThresholds]);

  // Client Directory Donut Visual (100% mathematically consistent)
  const customersDonutData = useMemo(() => {
    if (customerDonutView === "TIER") {
      const enterpriseCount = customers.filter((c) => (c.lifetimeSpendRupees || 0) >= tierThresholds.enterpriseRupees).length;
      const primeCount = customers.filter(
        (c) => (c.lifetimeSpendRupees || 0) >= tierThresholds.primeRupees && (c.lifetimeSpendRupees || 0) < tierThresholds.enterpriseRupees
      ).length;
      const studioCount = customers.filter(
        (c) => (c.lifetimeSpendRupees || 0) > 0 && (c.lifetimeSpendRupees || 0) < tierThresholds.primeRupees
      ).length;
      const prospectCount = customers.filter((c) => (c.totalOrders || 0) === 0).length;

      const slices = [
        {
          id: "ENTERPRISE",
          label: `Enterprise (${formatPrice(tierThresholds.enterpriseRupees)}+)`,
          count: enterpriseCount,
          color: palette.midnight,
          filterKey: "HIGH_VALUE" as const,
        },
        {
          id: "PRIME",
          label: `Prime (${formatPrice(tierThresholds.primeRupees)}–${formatPrice(tierThresholds.enterpriseRupees)})`,
          count: primeCount,
          color: palette.slate,
          filterKey: "ACTIVE" as const,
        },
        {
          id: "STUDIO",
          label: `Studio (<${formatPrice(tierThresholds.primeRupees)})`,
          count: studioCount,
          color: palette.camel,
          filterKey: "ACTIVE" as const,
        },
        {
          id: "PROSPECTS",
          label: "Registered Prospects",
          count: prospectCount,
          color: palette.sky,
          filterKey: "PROSPECTS" as const,
        },
      ].filter((s) => s.count > 0);

      const totalCount = slices.reduce((acc, s) => acc + s.count, 0) || 1;
      return {
        slices: slices.map((s) => ({
          ...s,
          pct: Math.round((s.count / totalCount) * 100),
        })),
        totalCount,
        title: "Client Lifetime Spend Tiers",
        centerNumber: totalCount,
        centerLabel: "Total Roster",
      };
    } else {
      const gstinCount = customers.filter((c) => Boolean(c.gstin)).length;
      const studioArchCount = customers.filter((c) => Boolean(c.practiceOrStudio) && !c.gstin).length;
      const retailCount = customers.filter((c) => !c.practiceOrStudio && !c.gstin).length;

      const slices = [
        { id: "GSTIN", label: "B2B GSTIN Verified", count: gstinCount, color: palette.emerald, filterKey: "GSTIN" as const },
        { id: "STUDIOS", label: "Architectural Practices", count: studioArchCount, color: palette.camel, filterKey: "ALL" as const },
        { id: "RETAIL", label: "Private Residential", count: retailCount, color: palette.slate, filterKey: "ALL" as const },
      ].filter((s) => s.count > 0);

      const totalCount = slices.reduce((acc, s) => acc + s.count, 0) || 1;
      return {
        slices: slices.map((s) => ({
          ...s,
          pct: Math.round((s.count / totalCount) * 100),
        })),
        totalCount,
        title: "Practice & Tax Structure",
        centerNumber: totalCount,
        centerLabel: "Accounts",
      };
    }
  }, [customers, customerDonutView, tierThresholds, palette]);

  // Filtered Customers
  const filteredCustomers = useMemo(() => {
    return customers.filter((c) => {
      if (customerFilter === "ACTIVE" && (c.totalOrders || 0) === 0) return false;
      if (customerFilter === "HIGH_VALUE" && (c.lifetimeSpendRupees || 0) < tierThresholds.enterpriseRupees) return false;
      if (customerFilter === "GSTIN" && !c.gstin) return false;
      if (customerFilter === "PROSPECTS" && (c.totalOrders || 0) > 0) return false;
      if (customerFilter === "GUESTS" && c.isRegistered !== false) return false;

      if (!customerSearchQuery.trim()) return true;
      const q = customerSearchQuery.toLowerCase();
      const name = (c.name || "").toLowerCase();
      const email = (c.email || "").toLowerCase();
      const phone = (c.phone || "").toLowerCase();
      const practice = (c.practiceOrStudio || "").toLowerCase();
      const gstin = (c.gstin || "").toLowerCase();
      const city = (c.city || "").toLowerCase();
      const state = (c.state || "").toLowerCase();
      const pin = (c.pincode || "").toLowerCase();

      return (
        name.includes(q) ||
        email.includes(q) ||
        phone.includes(q) ||
        practice.includes(q) ||
        gstin.includes(q) ||
        city.includes(q) ||
        state.includes(q) ||
        pin.includes(q)
      );
    });
  }, [customers, customerFilter, customerSearchQuery]);

  // Workshop Queue (Grace) KPIs
  const workshopKpis = useMemo(() => {
    const mtoOrders = orders.filter((o) => o.mode === "MADE_TO_ORDER");
    const activeMtoOrders = mtoOrders.filter((o) => o.status !== "CANCELLED" && o.status !== "REFUNDED");
    const graceLockedOrders = activeMtoOrders.filter(
      (o) =>
        (o.status === "CONFIRMED" || o.status === "GRACE_PERIOD_ACTIVE") &&
        (o.isGraceActive ?? (o.graceDaysRemaining ?? 0) > 0)
    );
    const releaseEligibleOrders = activeMtoOrders.filter(
      (o) =>
        (o.status === "CONFIRMED" || o.status === "GRACE_PERIOD_ACTIVE") &&
        !o.isGraceActive &&
        (o.graceDaysRemaining ?? 0) <= 0
    );
    const inWorkshopOrders = activeMtoOrders.filter(
      (o) =>
        o.status === "WORKSHOP_CRAFTING" ||
        o.status === "IN_PRODUCTION" ||
        o.status === "PRODUCTION_COMPLETED" ||
        o.status === "AWAITING_DISPATCH"
    );
    const cancelledOrders = mtoOrders.filter((o) => o.status === "CANCELLED" || o.status === "REFUNDED");

    const earliestGraceOrder =
      graceLockedOrders.length > 0
        ? [...graceLockedOrders].sort((a, b) => (a.graceDaysRemaining ?? 7) - (b.graceDaysRemaining ?? 7))[0]
        : null;

    const minGraceDays = earliestGraceOrder ? (earliestGraceOrder.graceDaysRemaining ?? 0) : null;
    const earliestReleaseDate = earliestGraceOrder?.releaseEligibleDate ?? null;

    const totalActiveVolume = activeMtoOrders.reduce((sum, o) => sum + (o.totalAmountRupees || 0), 0);
    const totalGraceVolume = graceLockedOrders.reduce((sum, o) => sum + (o.totalAmountRupees || 0), 0);
    const totalCancelledRefunded = cancelledOrders.reduce((sum, o) => sum + (o.amountPaidRupees || 0), 0);

    const feasibleCount = activeMtoOrders.filter((o) => {
      const match = pincodes.find((p) => p.pincode === o.pincode);
      return match ? match.isServiceable : false;
    }).length;
    const feasibilityRate = activeMtoOrders.length > 0 ? Math.round((feasibleCount / activeMtoOrders.length) * 100) : 100;

    return {
      totalMtoCount: mtoOrders.length,
      activeMtoCount: activeMtoOrders.length,
      graceLockedCount: graceLockedOrders.length,
      releaseEligibleCount: releaseEligibleOrders.length,
      inWorkshopCount: inWorkshopOrders.length,
      cancelledCount: cancelledOrders.length,
      minGraceDays,
      earliestReleaseDate,
      earliestGraceOrder,
      totalActiveVolume,
      totalGraceVolume,
      totalCancelledRefunded,
      feasibilityRate,
    };
  }, [orders, pincodes]);

  // Workshop Pipeline Donut Data (100% mathematically consistent)
  const workshopDonutData = useMemo(() => {
    const mtoOrders = orders.filter((o) => o.mode === "MADE_TO_ORDER");
    const activeMtoOrders = mtoOrders.filter((o) => o.status !== "CANCELLED" && o.status !== "REFUNDED");
    const cancelledOrders = mtoOrders.filter((o) => o.status === "CANCELLED" || o.status === "REFUNDED");

    if (workshopDonutView === "PIPELINE") {
      const graceCount = workshopKpis.graceLockedCount;
      const releaseReadyCount = workshopKpis.releaseEligibleCount;
      const craftingQcCount = workshopKpis.inWorkshopCount;
      const dispatchedCount = activeMtoOrders.filter((o) => o.status === "DISPATCHED" || o.status === "DELIVERED").length;
      const cancelledCount = cancelledOrders.length;

      const slices = [
        { id: "GRACE", label: "Grace Lock (Cooling)", count: graceCount, color: palette.camel, filterKey: "GRACE_LOCKED" as const },
        { id: "RELEASE_READY", label: "Day 8 Release Ready", count: releaseReadyCount, color: palette.sand, filterKey: "RELEASE_ELIGIBLE" as const },
        { id: "CRAFTING_QC", label: "In Crafting & QC", count: craftingQcCount, color: palette.emerald, filterKey: "IN_WORKSHOP" as const },
        { id: "DISPATCHED", label: "Dispatched / Transit", count: dispatchedCount, color: palette.slate, filterKey: "ALL" as const },
        { id: "CANCELLED", label: "Pre-Prod Cancelled", count: cancelledCount, color: palette.rose, filterKey: "CANCELLED" as const },
      ].filter((s) => s.count > 0);

      const totalCount = slices.reduce((acc, s) => acc + s.count, 0) || 1;
      return {
        slices: slices.map((s) => ({
          ...s,
          pct: Math.round((s.count / totalCount) * 100),
        })),
        totalCount,
        title: "Made-to-Order Workshop Lifecycle",
        centerNumber: totalCount,
        centerLabel: "MTO Pieces",
      };
    } else {
      const fullyPaidCount = activeMtoOrders.filter((o) => o.balanceDueRupees <= 0).length;
      const advancePaidCount = activeMtoOrders.filter((o) => o.balanceDueRupees > 0).length;
      const cancelledCount = cancelledOrders.length;

      const slices = [
        { id: "FULLY_PAID", label: "100% Settled Upfront", count: fullyPaidCount, color: palette.emerald, filterKey: "ALL" as const },
        { id: "ADVANCE_PAID", label: "25% Advance Paid (75% Due)", count: advancePaidCount, color: palette.camel, filterKey: "ALL" as const },
        { id: "REFUNDED", label: "100% Statutory Refunded", count: cancelledCount, color: palette.rose, filterKey: "CANCELLED" as const },
      ].filter((s) => s.count > 0);

      const totalCount = slices.reduce((acc, s) => acc + s.count, 0) || 1;
      return {
        slices: slices.map((s) => ({
          ...s,
          pct: Math.round((s.count / totalCount) * 100),
        })),
        totalCount,
        title: "MTO Commercial Payment Status",
        centerNumber: totalCount,
        centerLabel: "Financial Gate",
      };
    }
  }, [orders, workshopDonutView, workshopKpis, palette]);

  // Filtered & Sorted Workshop Orders
  const filteredWorkshopOrders = useMemo(() => {
    const list = orders
      .filter((o) => o.mode === "MADE_TO_ORDER")
      .filter((order) => {
        const isCancelled = order.status === "CANCELLED" || order.status === "REFUNDED";
        const isConfirmedAwaitingRelease = order.status === "CONFIRMED" || order.status === "GRACE_PERIOD_ACTIVE";
        const isGraceActive = isConfirmedAwaitingRelease && (order.isGraceActive ?? (order.graceDaysRemaining ?? 0) > 0);
        const isReleaseEligible = isConfirmedAwaitingRelease && !isGraceActive;
        const isInWorkshop =
          order.status === "WORKSHOP_CRAFTING" ||
          order.status === "IN_PRODUCTION" ||
          order.status === "PRODUCTION_COMPLETED" ||
          order.status === "AWAITING_DISPATCH";

        // Workflow Stage Gating: In ACTIONABLE_ONLY mode, hide orders still locked in grace
        if (workshopPipelineView === "ACTIONABLE_ONLY" && isGraceActive) return false;

        if (workshopFilter === "GRACE_LOCKED" && !isGraceActive) return false;
        if (workshopFilter === "RELEASE_ELIGIBLE" && !isReleaseEligible) return false;
        if (workshopFilter === "IN_WORKSHOP" && !isInWorkshop) return false;
        if (workshopFilter === "CANCELLED" && !isCancelled) return false;

        if (!workshopSearchQuery.trim()) return true;
        const q = workshopSearchQuery.toLowerCase();
        const num = (order.orderNumber || "").toLowerCase();
        const name = (order.customerName || "").toLowerCase();
        const email = (order.email || "").toLowerCase();
        const phone = (order.phone || "").toLowerCase();
        const city = (order.city || "").toLowerCase();
        const pin = (order.pincode || "").toLowerCase();
        const items = order.items?.map((it) => it.name.toLowerCase()).join(" ") || "";

        return (
          num.includes(q) ||
          name.includes(q) ||
          email.includes(q) ||
          phone.includes(q) ||
          city.includes(q) ||
          pin.includes(q) ||
          items.includes(q)
        );
      });

    return list.sort((a, b) => {
      if (workshopSortBy === "GRACE_ASC") {
        const aGrace = a.graceDaysRemaining ?? 99;
        const bGrace = b.graceDaysRemaining ?? 99;
        return aGrace - bGrace;
      }
      if (workshopSortBy === "GRACE_DESC") {
        const aGrace = a.graceDaysRemaining ?? -1;
        const bGrace = b.graceDaysRemaining ?? -1;
        return bGrace - aGrace;
      }
      if (workshopSortBy === "DATE_DESC") {
        return new Date(b.placedAt || 0).getTime() - new Date(a.placedAt || 0).getTime();
      }
      if (workshopSortBy === "AMOUNT_DESC") {
        return (b.totalAmountRupees || 0) - (a.totalAmountRupees || 0);
      }
      return 0;
    });
  }, [orders, workshopFilter, workshopSearchQuery, workshopSortBy]);

  // Logistics & AWB Management KPIs
  const dispatchKpis = useMemo(() => {
    const activeOrders = orders.filter((o) => o.status !== "CANCELLED" && o.status !== "REFUNDED");
    const inTransitOrders = activeOrders.filter((o) => o.status === "DISPATCHED");
    const deliveredOrders = activeOrders.filter((o) => o.status === "DELIVERED");
    const paymentBlockedOrders = activeOrders.filter(
      (o) => o.balanceDueRupees > 0 && o.status !== "DISPATCHED" && o.status !== "DELIVERED"
    );
    const readyAwbOrders = activeOrders.filter(
      (o) => o.balanceDueRupees <= 0 && o.status !== "DISPATCHED" && o.status !== "DELIVERED"
    );

    const inTransitValue = inTransitOrders.reduce((acc, o) => acc + (o.totalAmountRupees || 0), 0);
    const readyAwbValue = readyAwbOrders.reduce((acc, o) => acc + (o.totalAmountRupees || 0), 0);
    const blockedBalanceTotal = paymentBlockedOrders.reduce((acc, o) => acc + (o.balanceDueRupees || 0), 0);

    const activeCarriers = Array.from(
      new Set(
        activeOrders
          .map((o) => o.carrierName?.trim())
          .filter((c): c is string => Boolean(c && c !== "To be assigned prior to dispatch"))
      )
    ).sort();

    const feasiblePinCount = activeOrders.filter((o) => {
      const match = pincodes.find((p) => p.pincode === o.pincode);
      return match ? match.isServiceable : true;
    }).length;
    const pinCoverageRate = activeOrders.length > 0 ? Math.round((feasiblePinCount / activeOrders.length) * 100) : 100;

    return {
      totalActiveCount: activeOrders.length,
      inTransitCount: inTransitOrders.length,
      inTransitValue,
      readyAwbCount: readyAwbOrders.length,
      readyAwbValue,
      paymentBlockedCount: paymentBlockedOrders.length,
      blockedBalanceTotal,
      deliveredCount: deliveredOrders.length,
      activeCarriers,
      pinCoverageRate,
    };
  }, [orders, pincodes]);

  // Dynamic carrier list for datalist autocomplete (Non-locked logistics partner policy)
  const allKnownCarriers = useMemo(() => {
    return Array.from(
      new Set(
        orders
          .map((o) => o.carrierName?.trim())
          .filter((c): c is string => Boolean(c && c !== "To be assigned prior to dispatch"))
      )
    ).sort();
  }, [orders]);

  // Logistics Donut Data (100% mathematically consistent)
  const dispatchDonutData = useMemo(() => {
    const activeOrders = orders.filter((o) => o.status !== "CANCELLED" && o.status !== "REFUNDED");

    if (dispatchDonutView === "STATUS") {
      const readyCount = dispatchKpis.readyAwbCount;
      const transitCount = dispatchKpis.inTransitCount;
      const blockedCount = dispatchKpis.paymentBlockedCount;
      const deliveredCount = dispatchKpis.deliveredCount;

      const slices = [
        { id: "READY_AWB", label: "Ready for AWB Booking", count: readyCount, color: palette.sky, filterKey: "READY_AWB" as const },
        { id: "TRANSIT", label: "In Transit (Active AWB)", count: transitCount, color: palette.slate, filterKey: "TRANSIT" as const },
        { id: "BLOCKED", label: "Payment Gate Blocked", count: blockedCount, color: palette.amber, filterKey: "BLOCKED" as const },
        { id: "DELIVERED", label: "Delivered to Patron", count: deliveredCount, color: palette.midnight, filterKey: "DELIVERED" as const },
      ].filter((s) => s.count > 0);

      const totalCount = slices.reduce((acc, s) => acc + s.count, 0) || 1;
      return {
        slices: slices.map((s) => ({
          ...s,
          pct: Math.round((s.count / totalCount) * 100),
        })),
        totalCount,
        title: "Dispatch Pipeline & Consignment Status",
        centerNumber: totalCount,
        centerLabel: "Active Shipments",
      };
    } else {
      // Group dynamically by carrierName without hardcoding any partner
      const carrierCounts: Record<string, number> = {};
      activeOrders.forEach((o) => {
        let name = (o.carrierName || "").trim();
        if (!name || name === "To be assigned prior to dispatch") {
          name = "Pending Carrier Allocation";
        }
        carrierCounts[name] = (carrierCounts[name] || 0) + 1;
      });

      const carrierColorPalette = [
        palette.midnight, palette.slate, palette.camel, palette.sand, palette.sky, palette.emerald
      ];

      const slices = Object.entries(carrierCounts).map(([carrier, count], idx) => ({
        id: `carrier_${idx}`,
        label: carrier,
        count,
        color: carrierColorPalette[idx % carrierColorPalette.length],
        filterKey: "ALL" as const,
        carrierName: carrier,
      }));

      const totalCount = slices.reduce((acc, s) => acc + s.count, 0) || 1;
      return {
        slices: slices.map((s) => ({
          ...s,
          pct: Math.round((s.count / totalCount) * 100),
        })),
        totalCount,
        title: "Dynamic Carrier Distribution (Non-Locked Policy)",
        centerNumber: totalCount,
        centerLabel: "Consignments",
      };
    }
  }, [orders, dispatchDonutView, dispatchKpis, palette]);

  // Filtered & Searched Dispatch Consignments
  const filteredDispatchOrders = useMemo(() => {
    return orders
      .filter((o) => o.status !== "CANCELLED" && o.status !== "REFUNDED")
      .filter((order) => {
        const isTransit = order.status === "DISPATCHED";
        const isDelivered = order.status === "DELIVERED";
        const isBlocked = order.balanceDueRupees > 0 && !isTransit && !isDelivered;
        const isReadyAwb = order.balanceDueRupees <= 0 && !isTransit && !isDelivered;

        // Workflow Stage Gating: In READY_ONLY mode, hide consignments pending balance payment
        if (dispatchPipelineView === "READY_ONLY" && isBlocked) return false;

        if (dispatchStatusFilter === "TRANSIT" && !isTransit) return false;
        if (dispatchStatusFilter === "DELIVERED" && !isDelivered) return false;
        if (dispatchStatusFilter === "BLOCKED" && !isBlocked) return false;
        if (dispatchStatusFilter === "READY_AWB" && !isReadyAwb) return false;

        if (dispatchCarrierFilter !== "ALL") {
          const ordCarrier = (order.carrierName || "").trim();
          if (dispatchCarrierFilter === "UNASSIGNED") {
            if (ordCarrier && ordCarrier !== "To be assigned prior to dispatch") return false;
          } else {
            if (ordCarrier !== dispatchCarrierFilter) return false;
          }
        }

        if (!dispatchSearchQuery.trim()) return true;
        const q = dispatchSearchQuery.toLowerCase();
        const num = (order.orderNumber || "").toLowerCase();
        const awb = (order.awbNumber || "").toLowerCase();
        const carrier = (order.carrierName || "").toLowerCase();
        const name = (order.customerName || "").toLowerCase();
        const phone = (order.phone || "").toLowerCase();
        const email = (order.email || "").toLowerCase();
        const city = (order.city || "").toLowerCase();
        const state = (order.state || "").toLowerCase();
        const pin = (order.pincode || "").toLowerCase();

        return (
          num.includes(q) ||
          awb.includes(q) ||
          carrier.includes(q) ||
          name.includes(q) ||
          phone.includes(q) ||
          email.includes(q) ||
          city.includes(q) ||
          state.includes(q) ||
          pin.includes(q)
        );
      });
  }, [orders, dispatchStatusFilter, dispatchCarrierFilter, dispatchSearchQuery]);

  // Dynamic Real-Time Synchronization between Physical Inventory Ledger and Catalogue
  const syncedCatalogue = useMemo(() => {
    return catalogue.map((catItem) => {
      // Find matching inventory items for this product
      const matchingInventory = inventory.filter(
        (inv) =>
          inv.productId === catItem.id ||
          Boolean(catItem.sku && inv.sku.startsWith(catItem.sku)) ||
          catItem.variants?.some((v) => v.id === inv.variantId || v.sku === inv.sku)
      );

      if (matchingInventory.length === 0) return catItem;

      const updatedVariants = catItem.variants?.map((v) => {
        const invMatch = matchingInventory.find(
          (inv) => inv.variantId === v.id || inv.sku === v.sku
        );
        return invMatch ? { ...v, stock: invMatch.availableStock } : v;
      });

      const totalAvailable = matchingInventory.reduce((sum, inv) => sum + inv.availableStock, 0);
      const totalReserved = matchingInventory.reduce((sum, inv) => sum + inv.reservedStock, 0);

      return {
        ...catItem,
        availableStock: totalAvailable,
        reservedStock: totalReserved,
        variants: updatedVariants,
      };
    });
  }, [catalogue, inventory]);

  // Catalogue & Inventory KPIs (Synchronized with live inventory ledger)
  const catalogueKpis = useMemo(() => {
    const totalEditions = syncedCatalogue.length;
    const publishedCount = syncedCatalogue.filter((c) => c.isPublished).length;
    const draftCount = totalEditions - publishedCount;

    const readyStockItems = syncedCatalogue.filter((c) => c.mode === "READY_STOCK");
    const mtoItems = syncedCatalogue.filter((c) => c.mode === "MADE_TO_ORDER");
    const quoteOnlyItems = syncedCatalogue.filter((c) => c.mode === "QUOTE_ONLY");

    const totalVariants = syncedCatalogue.reduce((sum, c) => sum + (c.variants?.length || 0), 0);
    const totalAvailableStock = readyStockItems.reduce((sum, c) => sum + (c.availableStock || 0), 0);
    const totalReservedStock = readyStockItems.reduce((sum, c) => sum + (c.reservedStock || 0), 0);

    const readyStockValuation = readyStockItems.reduce((sum, c) => {
      if (c.variants && c.variants.length > 0) {
        return sum + c.variants.reduce((vSum, v) => vSum + (v.stock || 0) * (v.priceRupees || c.priceRupees), 0);
      }
      return sum + (c.availableStock || 0) * (c.priceRupees || 0);
    }, 0);

    const minPrice = syncedCatalogue.length > 0 ? Math.min(...syncedCatalogue.map((c) => c.minPriceRupees || c.priceRupees)) : 0;
    const maxPrice = syncedCatalogue.length > 0 ? Math.max(...syncedCatalogue.map((c) => c.maxPriceRupees || c.priceRupees)) : 0;

    const categories = Array.from(new Set(syncedCatalogue.map((c) => c.category).filter(Boolean))).sort();

    return {
      totalEditions,
      publishedCount,
      draftCount,
      readyStockCount: readyStockItems.length,
      mtoCount: mtoItems.length,
      quoteOnlyCount: quoteOnlyItems.length,
      totalVariants,
      totalAvailableStock,
      totalReservedStock,
      readyStockValuation,
      minPrice,
      maxPrice,
      categories,
    };
  }, [syncedCatalogue]);

  // Catalogue Donut Data (100% mathematically consistent)
  const catalogueDonutData = useMemo(() => {
    if (catalogueDonutView === "STATUS") {
      const publishedCount = catalogueKpis.publishedCount;
      const draftCount = catalogueKpis.draftCount;

      const slices = [
        { id: "PUBLISHED", label: "Live Published on Storefront", count: publishedCount, color: palette.emerald, filterKey: "ALL" as const, statusFilter: "PUBLISHED" as const },
        { id: "DRAFT", label: "Draft (Unpublished / In Studio Review)", count: draftCount, color: palette.amber, filterKey: "ALL" as const, statusFilter: "DRAFT" as const },
      ].filter((s) => s.count > 0);

      const totalCount = slices.reduce((acc, s) => acc + s.count, 0) || 1;
      return {
        slices: slices.map((s) => ({
          ...s,
          pct: Math.round((s.count / totalCount) * 100),
        })),
        totalCount,
        title: "Publication Status & Commercial Readiness",
        centerNumber: totalCount,
        centerLabel: "Editions",
      };
    } else if (catalogueDonutView === "MODE") {
      const readyCount = catalogueKpis.readyStockCount;
      const mtoCount = catalogueKpis.mtoCount;
      const quoteCount = catalogueKpis.quoteOnlyCount;

      const slices = [
        { id: "READY_STOCK", label: "Ready Stock (Immediate Dispatch)", count: readyCount, color: palette.emerald, filterKey: "READY_STOCK" as const },
        { id: "MADE_TO_ORDER", label: "Made to Order (Workshop Craft)", count: mtoCount, color: palette.camel, filterKey: "MADE_TO_ORDER" as const },
        { id: "QUOTE_ONLY", label: "Quote Only / Bespoke Proposal", count: quoteCount, color: palette.slate, filterKey: "QUOTE_ONLY" as const },
      ].filter((s) => s.count > 0);

      const totalCount = slices.reduce((acc, s) => acc + s.count, 0) || 1;
      return {
        slices: slices.map((s) => ({
          ...s,
          pct: Math.round((s.count / totalCount) * 100),
        })),
        totalCount,
        title: "Purchase Mode & Commercial Distribution",
        centerNumber: totalCount,
        centerLabel: "Editions",
      };
    } else {
      // Group by Category
      const categoryCounts: Record<string, number> = {};
      syncedCatalogue.forEach((c) => {
        const cat = c.category || "Uncategorized";
        categoryCounts[cat] = (categoryCounts[cat] || 0) + 1;
      });

      const catColors = [palette.camel, palette.sky, palette.emerald, palette.amber, palette.sand, palette.slate, palette.midnight];
      const slices = Object.entries(categoryCounts).map(([cat, count], idx) => ({
        id: `cat_${idx}`,
        label: cat,
        count,
        color: catColors[idx % catColors.length],
        filterKey: "ALL" as const,
        categoryName: cat,
      }));

      const totalCount = slices.reduce((acc, s) => acc + s.count, 0) || 1;
      return {
        slices: slices.map((s) => ({
          ...s,
          pct: Math.round((s.count / totalCount) * 100),
        })),
        totalCount,
        title: "Curated Architectural Collections",
        centerNumber: totalCount,
        centerLabel: "Works",
      };
    }
  }, [syncedCatalogue, catalogueDonutView, catalogueKpis, palette]);

  // Dynamic contextual counts for publication status scoped by current mode & category
  const catalogueStatusCounts = useMemo(() => {
    const scoped = syncedCatalogue.filter((item) => {
      if (catalogueModeFilter !== "ALL" && item.mode !== catalogueModeFilter) return false;
      if (catalogueCategoryFilter !== "ALL" && item.category !== catalogueCategoryFilter) return false;
      return true;
    });
    return {
      all: scoped.length,
      published: scoped.filter((c) => c.isPublished).length,
      draft: scoped.filter((c) => !c.isPublished).length,
    };
  }, [syncedCatalogue, catalogueModeFilter, catalogueCategoryFilter]);

  // Filtered & Searched Catalogue Items
  const filteredCatalogue = useMemo(() => {
    return syncedCatalogue.filter((item) => {
      if (catalogueModeFilter !== "ALL" && item.mode !== catalogueModeFilter) return false;
      if (catalogueCategoryFilter !== "ALL" && item.category !== catalogueCategoryFilter) return false;
      if (catalogueStatusFilter === "PUBLISHED" && !item.isPublished) return false;
      if (catalogueStatusFilter === "DRAFT" && item.isPublished) return false;

      if (!catalogueSearchQuery.trim()) return true;
      const q = catalogueSearchQuery.toLowerCase();
      const name = (item.name || "").toLowerCase();
      const sku = (item.sku || "").toLowerCase();
      const slug = (item.slug || "").toLowerCase();
      const cat = (item.category || "").toLowerCase();
      const subcat = (item.subcategory || "").toLowerCase();
      const materials = (item.materials || []).join(" ").toLowerCase();
      const variantSkus = (item.variants || []).map((v) => `${v.sku} ${v.title} ${v.materialFinish || ""}`).join(" ").toLowerCase();

      return (
        name.includes(q) ||
        sku.includes(q) ||
        slug.includes(q) ||
        cat.includes(q) ||
        subcat.includes(q) ||
        materials.includes(q) ||
        variantSkus.includes(q)
      );
    });
  }, [catalogue, catalogueModeFilter, catalogueCategoryFilter, catalogueStatusFilter, catalogueSearchQuery]);

  const toggleCatalogueItemExpanded = (id: string) => {
    setExpandedCatalogueItemIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };



  const handleCopyQuoteLink = async (quoteNumber: string) => {
    const link = getStorefrontUrl(`/quote/${quoteNumber}`);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(link);
      }
    } catch {
      // Clipboard fallback
    }
    setCopiedQuoteNumber(quoteNumber);
    setActionFeedback({
      type: "success",
      text: `Copied proposal URL for ${quoteNumber}: ${link}`,
    });
    setTimeout(() => {
      setCopiedQuoteNumber((curr) => (curr === quoteNumber ? null : curr));
    }, 4000);
  };

  const handleOpenProposalFromInquiry = (inq: BulkInquiry) => {
    const parsedItems =
      inq.lineItems && inq.lineItems.length > 0
        ? inq.lineItems
        : parseInquiryLineItems(inq.lineItemsJson, inq.specifications);

    const units = Math.max(1, inq.quantityUnits || 10);
    const resolvedLineItems =
      parsedItems.length > 0
        ? parsedItems.map((item) => ({
            name: item.name,
            finish: item.finish || "Studio Hand-Crafted Patina Finish",
            quantity: Math.max(1, Number(item.quantity) || 1),
            unitPriceRupees: Math.max(1, Number(item.unitPriceRupees) || 1000),
          }))
        : [
            {
              name: inq.requestedEditions || "Bespoke Architectural Editions",
              finish: "Studio Hand-Crafted Patina Finish",
              quantity: units,
              unitPriceRupees: Math.round(125000 / units),
            },
          ];

    setProposalForm({
      inquiryId: inq.id,
      customerName: inq.clientName,
      customerEmail: inq.email,
      customerPhone: inq.phone,
      deliveryPincode: inq.destinationPincode || "110001",
      lineItems: resolvedLineItems,
      deliveryChargeRupees: 4500,
      estimatedLeadWeeks: 6,
      notes: `Client Inquiry Brief (${inq.inquiryNumber || inq.id}):\n${inq.specifications || "Trade / hospitality consignment"}`,
    });
    setIsProposalModalOpen(true);
  };

  // Release MTO order to workshop (strict Day 8 IST enforcement)
  const handleReleaseToProduction = async (orderId: string) => {
    setActionFeedback(null);
    if (!isActionPermitted(currentStaff.role, "WORKSHOP_RELEASE")) {
      setActionFeedback({
        type: "error",
        text: `Unauthorized: Role '${currentStaff.role}' cannot release orders to workshop. Requires Production Staff or Super Admin.`,
      });
      return;
    }
    const target = orders.find((o) => o.id === orderId);
    try {
      const res = await fetch(`/api/orders/${orderId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "RELEASE_TO_WORKSHOP",
          staffName: currentStaff.name,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setActionFeedback({
          type: "error",
          text: data.message || data.error || "Unable to release order to workshop.",
        });
        return;
      }
      logAuditAction(
        "PRODUCTION_RELEASE",
        "Order",
        target?.orderNumber || orderId,
        `Released to workshop crafting. Initial 7-day confirmation grace concluded.`
      );
      setActionFeedback({
        type: "success",
        text: data.message || `Released ${target?.orderNumber || orderId} to workshop machining.`,
      });
      await syncBackendData();
    } catch (err) {
      setActionFeedback({
        type: "error",
        text: `Backend release failed: ${(err as Error).message}`,
      });
    }
  };

  // Cancel order pre-production / pre-dispatch (100% refund)
  const handleCancelOrder = async (
    orderId: string,
    reason?: string,
    refundUtr?: string,
    refundGateway?: string
  ) => {
    setActionFeedback(null);
    if (!isActionPermitted(currentStaff.role, "ORDER_CANCEL")) {
      setActionFeedback({
        type: "error",
        text: `Unauthorized: Role '${currentStaff.role}' does not have permission to cancel orders.`,
      });
      return;
    }
    setIsCancellingOrder(true);
    const target = orders.find((o) => o.id === orderId);
    try {
      const res = await fetch(`/api/orders/${orderId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "CANCEL_ORDER",
          staffName: currentStaff.name,
          refundReference: refundUtr?.trim() || undefined,
          refundGateway: refundGateway || "PHONEPE_REFUND",
          refundNotes: reason || "100% pre-production / pre-dispatch statutory refund.",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setActionFeedback({
          type: "error",
          text: data.message || data.error || "Unable to cancel order.",
        });
        return;
      }
      logAuditAction(
        "ORDER_CANCELLED_REFUND",
        "Order",
        target?.orderNumber || orderId,
        `Processed 100% pre-production refund (₹${(target?.amountPaidRupees || 0).toLocaleString("en-IN")}). Reason: ${reason || "Statutory cancellation"}`
      );
      setActionFeedback({
        type: "success",
        text: data.message || `Order ${target?.orderNumber || orderId} cancelled cleanly. 100% refund recorded.`,
      });
      setCancelOrderModal(null);
      if (selectedOrder && selectedOrder.id === orderId) {
        setSelectedOrder((prev) =>
          prev
            ? {
                ...prev,
                status: "CANCELLED" as any,
                balanceDueRupees: 0,
                refund: {
                  amountRupees: prev.amountPaidRupees,
                  reference: refundUtr?.trim() || "REF-COMPLETED",
                  gateway: refundGateway || "PHONEPE_REFUND",
                  status: "COMPLETED",
                  verifiedAt: "Just now",
                },
              }
            : null
        );
      }
      await syncBackendData();
    } catch (err) {
      setActionFeedback({
        type: "error",
        text: `Backend cancel failed: ${(err as Error).message}`,
      });
    } finally {
      setIsCancellingOrder(false);
    }
  };

  // Record or update refund reference (Bank UTR / Gateway transaction ID)
  const handleUpdateRefundReference = async (orderId: string) => {
    if (!refundUtrInput.trim()) return;
    if (!isActionPermitted(currentStaff.role, "ORDER_REFUND_MANAGE")) {
      setActionFeedback({ type: "error", text: `Unauthorized: Role '${currentStaff.role}' does not have permission to update refund records. Requires Commerce Admin or Super Admin.` });
      return;
    }
    setIsUpdatingRefund(true);
    try {
      const res = await fetch(`/api/orders/${orderId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "UPDATE_REFUND",
          refundReference: refundUtrInput.trim(),
          refundGateway: "PHONEPE_REFUND",
          staffName: currentStaff.name,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setActionFeedback({ type: "error", text: data.message || data.error || "Failed to update refund record." });
        return;
      }
      logAuditAction(
        "ORDER_REFUND_UPDATED",
        "Order",
        selectedOrder?.orderNumber || orderId,
        `Recorded refund gateway/UTR reference ${refundUtrInput.trim()}.`
      );
      await syncBackendData();
      if (selectedOrder) {
        setSelectedOrder({
          ...selectedOrder,
          refund: {
            amountRupees: selectedOrder.refund?.amountRupees ?? selectedOrder.amountPaidRupees,
            status: "COMPLETED",
            reference: refundUtrInput.trim(),
            gateway: "PHONEPE_REFUND",
            verifiedAt: "Just now",
          },
        });
      }
      setActionFeedback({ type: "success", text: "Refund reference / UTR recorded successfully." });
    } catch (err) {
      setActionFeedback({ type: "error", text: (err as Error).message || "Network error updating refund." });
    } finally {
      setIsUpdatingRefund(false);
    }
  };

  // Upload local workshop QC images to /uploads/qc/<orderNumber>/
  const handleQcFileUpload = async (files: FileList | File[] | null) => {
    if (!qcOrderModal || !files) return;
    const fileArray = Array.from(files);
    if (fileArray.length === 0) return;

    setIsUploadingQc(true);
    setQcUploadError(null);

    const validFiles: File[] = [];
    for (const f of fileArray) {
      const ext = f.name.slice(f.name.lastIndexOf(".")).toLowerCase();
      if (![".jpg", ".jpeg", ".png", ".webp"].includes(ext)) {
        setQcUploadError(`Unsupported format "${ext || "unknown"}". Allowed: .jpg, .jpeg, .png, .webp`);
        setIsUploadingQc(false);
        return;
      }
      if (f.size > 8 * 1024 * 1024) {
        setQcUploadError(`File "${f.name}" exceeds 8MB (${(f.size / (1024 * 1024)).toFixed(1)}MB). Please resize before uploading.`);
        setIsUploadingQc(false);
        return;
      }
      validFiles.push(f);
    }

    try {
      const formData = new FormData();
      validFiles.forEach((f) => formData.append("files", f));
      const res = await fetch(`/api/admin/orders/${qcOrderModal.id}/qc-upload`, {
        method: "POST",
        body: formData,
      });
      const text = await res.text();
      let data: any = {};
      try {
        data = JSON.parse(text);
      } catch {
        setQcUploadError(`Upload failed (HTTP ${res.status}): ${text.slice(0, 120)}`);
        return;
      }
      if (!res.ok || !Array.isArray(data.urls)) {
        setQcUploadError(data.error || "Failed to upload workshop QC images.");
        return;
      }
      const existing = parseQcImagesList(qcImageInput);
      const merged = Array.from(new Set([...existing, ...data.urls]));
      setQcImageInput(merged.join("\n"));
    } catch (err) {
      setQcUploadError(`Upload network failure: ${(err as Error).message}`);
    } finally {
      setIsUploadingQc(false);
    }
  };

  // Save Workshop QC Inspection Photos & Notes
  const handleSaveQc = async () => {
    if (!qcOrderModal) return;
    setQcUploadError(null);
    if (!isActionPermitted(currentStaff.role, "QC_PHOTO_UPLOAD")) {
      setQcUploadError(`Unauthorized: Role '${currentStaff.role}' does not have permission to publish QC inspections. Requires Production Staff or Super Admin.`);
      return;
    }
    const images = parseQcImagesList(qcImageInput);

    try {
      const res = await fetch(`/api/orders/${qcOrderModal.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "UPDATE_QC",
          qcNotes: qcNotesInput.trim(),
          qcImages: images,
          staffName: currentStaff.name,
        }),
      });
      const text = await res.text();
      let data: any = {};
      try {
        data = JSON.parse(text);
      } catch {
        setQcUploadError(`Server response error (${res.status}): ${text.slice(0, 120)}`);
        return;
      }
      if (!res.ok) {
        setQcUploadError(data.message || data.error || "Unable to save QC inspection.");
        return;
      }
      logAuditAction(
        "QC_PHOTOS_PUBLISHED",
        "Order",
        qcOrderModal.orderNumber,
        `Uploaded ${images.length} QC verification photo(s) with craftsman quality notes.`
      );
      setActionFeedback({
        type: "success",
        text: data.message || `Published ${images.length} QC photo(s) for ${qcOrderModal.orderNumber}.`,
      });
      setQcOrderModal(null);
      setQcNotesInput("");
      setQcImageInput("");
      await syncBackendData();
    } catch (err) {
      setQcUploadError(`Backend QC save failed: ${(err as Error).message}`);
    }
  };

  // Save AWB and Carrier with HARD 100% PAYMENT LOCKOUT
  const handleSaveAwb = async (orderId: string) => {
    if (!awbInput.trim()) return;
    setActionFeedback(null);
    const targetOrder = orders.find((o) => o.id === orderId);

    if (!isActionPermitted(currentStaff.role, "DISPATCH_AWB")) {
      setActionFeedback({
        type: "error",
        text: `Unauthorized: Role '${currentStaff.role}' does not have permission to assign carrier AWBs.`,
      });
      return;
    }

    // HARD SECURITY GATE: 100% cumulative payment verified before dispatch
    if (targetOrder && targetOrder.balanceDueRupees > 0) {
      setActionFeedback({
        type: "error",
        text: `Dispatch Blocked — 100% Payment Required. Balance Due: ₹${targetOrder.balanceDueRupees.toLocaleString("en-IN")}.`,
      });
      return;
    }

    const finalCarrier = carrierInput.trim() || (targetOrder?.carrierName && targetOrder.carrierName !== "To be assigned prior to dispatch" ? targetOrder.carrierName : "Direct Courier Freight");
    const finalAwb = awbInput.trim().toUpperCase();

    try {
      const res = await fetch(`/api/orders/${orderId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "DISPATCH",
          carrierName: finalCarrier,
          awbNumber: finalAwb,
          staffName: currentStaff.name,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setActionFeedback({
          type: "error",
          text: data.message || data.error || "Unable to dispatch order.",
        });
        return;
      }
      logAuditAction(
        "AWB_ASSIGNED",
        "Order",
        targetOrder?.orderNumber || orderId,
        `Assigned carrier ${finalCarrier} with AWB tracking ${finalAwb}.`
      );
      setActionFeedback({
        type: "success",
        text: data.message || `Dispatched ${targetOrder?.orderNumber || orderId} via ${finalCarrier}.`,
      });
      setEditingAwbId(null);
      setCarrierInput("");
      setAwbInput("");
      await syncBackendData();
    } catch (err) {
      setActionFeedback({
        type: "error",
        text: `Backend dispatch failed: ${(err as Error).message}`,
      });
    }
  };

  const handleMarkDelivered = async (orderId: string) => {
    setActionFeedback(null);
    if (!isActionPermitted(currentStaff.role, "DISPATCH_AWB")) {
      setActionFeedback({
        type: "error",
        text: `Unauthorized: Role '${currentStaff.role}' cannot update delivery status.`,
      });
      return;
    }
    const targetOrder = orders.find((o) => o.id === orderId);
    try {
      const res = await fetch(`/api/orders/${orderId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "MARK_DELIVERED",
          staffName: currentStaff.name,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setActionFeedback({
          type: "error",
          text: data.message || data.error || "Unable to mark order delivered.",
        });
        return;
      }
      logAuditAction(
        "ORDER_DELIVERED",
        "Order",
        targetOrder?.orderNumber || orderId,
        "Marked consignment delivered cleanly."
      );
      setActionFeedback({
        type: "success",
        text: data.message || `Order ${targetOrder?.orderNumber || orderId} marked delivered.`,
      });
      await syncBackendData();
    } catch (err) {
      setActionFeedback({
        type: "error",
        text: `Backend update failed: ${(err as Error).message}`,
      });
    }
  };

  // Send reply to support ticket
  const handleSendTicketReply = async () => {
    if (!selectedTicket || !ticketReplyText.trim()) return;
    if (!isActionPermitted(currentStaff.role, "TICKET_MANAGE")) {
      setActionFeedback({ type: "error", text: `Unauthorized: Role '${currentStaff.role}' does not have permission to reply to support tickets. Requires Support Staff or Super Admin.` });
      return;
    }

    try {
      const data = await fetchJson<{
        success: boolean;
        message: {
          id: string;
          sender: "STAFF" | "CUSTOMER";
          authorName: string;
          text: string;
          timestamp: string;
        };
        ticketStatus: "OPEN" | "IN_PROGRESS" | "RESOLVED";
      }>(`/api/tickets/${encodeURIComponent(selectedTicket.id)}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: ticketReplyText.trim(),
          sender: "STAFF",
          authorName: currentStaff.name,
          status: "IN_PROGRESS",
        }),
      });

      const newMsg = data?.message || {
        id: `msg_${Date.now()}`,
        sender: "STAFF" as const,
        authorName: currentStaff.name,
        text: ticketReplyText.trim(),
        timestamp:
          new Date().toLocaleDateString("en-IN", {
            day: "numeric",
            month: "short",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          }) + " IST",
      };

      setTickets((prev) =>
        prev.map((t) => {
          if (t.id === selectedTicket.id) {
            const updated = {
              ...t,
              status: "IN_PROGRESS" as const,
              messages: [...t.messages, newMsg],
            };
            setSelectedTicket(updated);
            return updated;
          }
          return t;
        })
      );

      logAuditAction(
        "TICKET_REPLY",
        "SupportTicket",
        selectedTicket.ticketNumber,
        `Staff reply dispatched: "${ticketReplyText.trim().substring(0, 60)}..."`
      );

      setTicketReplyText("");
    } catch (err) {
      console.warn("Backend ticket reply error:", err);
      setActionFeedback({
        type: "error",
        text: `Reply dispatch failed: ${(err as Error).message}`,
      });
    }
  };

  const handleUpdateTicketStatus = async (ticketId: string, newStatus: "OPEN" | "IN_PROGRESS" | "RESOLVED") => {
    if (!isActionPermitted(currentStaff.role, "TICKET_MANAGE")) {
      setActionFeedback({ type: "error", text: `Unauthorized: Role '${currentStaff.role}' cannot update ticket status. Requires Support Staff or Super Admin.` });
      return;
    }
    try {
      await fetchJson(`/api/tickets/${encodeURIComponent(ticketId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: newStatus, staffName: currentStaff.name }),
      });
      setTickets((prev) =>
        prev.map((t) => {
          if (t.id === ticketId || t.ticketNumber === ticketId) {
            const updated = { ...t, status: newStatus };
            if (selectedTicket?.id === t.id) setSelectedTicket(updated);
            return updated;
          }
          return t;
        })
      );
      logAuditAction(
        "TICKET_STATUS_UPDATED",
        "SupportTicket",
        selectedTicket?.ticketNumber || ticketId,
        `Status updated to ${newStatus}.`
      );
    } catch (err) {
      console.warn("Backend ticket status update error:", err);
      setActionFeedback({
        type: "error",
        text: `Status update failed: ${(err as Error).message}`,
      });
    }
  };

  const handleUpdateTicketPriority = async (ticketId: string, newPriority: "NORMAL" | "HIGH" | "URGENT") => {
    if (!isActionPermitted(currentStaff.role, "TICKET_MANAGE")) {
      setActionFeedback({ type: "error", text: `Unauthorized: Role '${currentStaff.role}' cannot update ticket priority. Requires Support Staff or Super Admin.` });
      return;
    }
    try {
      await fetchJson(`/api/tickets/${encodeURIComponent(ticketId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ priority: newPriority, staffName: currentStaff.name }),
      });
      setTickets((prev) =>
        prev.map((t) => {
          if (t.id === ticketId || t.ticketNumber === ticketId) {
            const updated = { ...t, priority: newPriority };
            if (selectedTicket?.id === t.id) setSelectedTicket(updated);
            return updated;
          }
          return t;
        })
      );
      logAuditAction(
        "TICKET_PRIORITY_UPDATED",
        "SupportTicket",
        selectedTicket?.ticketNumber || ticketId,
        `Priority updated to ${newPriority}.`
      );
    } catch (err) {
      console.warn("Backend ticket priority update error:", err);
      setActionFeedback({
        type: "error",
        text: `Priority update failed: ${(err as Error).message}`,
      });
    }
  };

  // Toggle ticket status to RESOLVED
  const handleResolveTicket = async (ticketId: string) => {
    await handleUpdateTicketStatus(ticketId, "RESOLVED");
  };

  // Adjust Physical Inventory Stock Handler (Synced to PostgreSQL)
  const handleAdjustStock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustStockModalItem) return;
    if (!isActionPermitted(currentStaff.role, "INVENTORY_MUTATE")) {
      setActionFeedback({ type: "error", text: `Unauthorized: Role '${currentStaff.role}' cannot adjust inventory.` });
      return;
    }

    const delta =
      adjustStockForm.type === "SCRAP_DISCREPANCY"
        ? -Math.abs(adjustStockForm.quantityDelta)
        : adjustStockForm.quantityDelta;

    const currentItem = adjustStockModalItem;

    try {
      const res = await fetchJson<{ success: boolean; ledger?: any; movement?: StockMovementRecord }>("/api/admin/inventory", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "ADJUST_STOCK",
          variantId: currentItem.variantId,
          quantityDelta: delta,
          type: adjustStockForm.type,
          referenceId: adjustStockForm.referenceId || "MANUAL-ADJ",
          notes: adjustStockForm.notes || `Stock adjusted by ${currentStaff.name}`,
          staffName: currentStaff.name,
        }),
      });

      const newOnHand = res.ledger?.onHandStock ?? Math.max(0, currentItem.onHandStock + delta);
      const newAvailable = res.ledger?.availableStock ?? Math.max(0, newOnHand - currentItem.reservedStock);

      setInventory((prev) =>
        prev.map((item) =>
          item.id === currentItem.id || item.variantId === currentItem.variantId
            ? {
                ...item,
                onHandStock: newOnHand,
                availableStock: newAvailable,
              }
            : item
        )
      );

      // Keep Catalogue availableStock in immediate lockstep with inventory adjustment
      setCatalogue((prev) =>
        prev.map((cat) => {
          if (cat.id !== currentItem.productId && !cat.variants?.some((v) => v.id === currentItem.variantId)) {
            return cat;
          }
          const updatedVariants = (cat.variants || []).map((v) =>
            v.id === currentItem.variantId ? { ...v, stock: newAvailable } : v
          );
          const newTotal = updatedVariants.reduce((sum, v) => sum + (v.stock || 0), 0);
          return {
            ...cat,
            availableStock: newTotal,
            variants: updatedVariants,
          };
        })
      );

      if (res.movement) {
        setStockMovements((prev) => [res.movement!, ...prev]);
      } else {
        const movement: StockMovementRecord = {
          id: `sm_${Date.now()}`,
          inventoryId: currentItem.id,
          sku: currentItem.sku,
          productName: currentItem.productName,
          type: adjustStockForm.type,
          quantity: delta,
          balanceAfter: newOnHand,
          referenceId: adjustStockForm.referenceId || "MANUAL-ADJ",
          notes: adjustStockForm.notes || `Stock adjusted by ${currentStaff.name}`,
          staffName: currentStaff.name,
          timestamp:
            new Date().toLocaleDateString("en-IN", {
              day: "numeric",
              month: "short",
              year: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            }) + " IST",
        };
        setStockMovements((prev) => [movement, ...prev]);
      }

      logAuditAction(
        "INVENTORY_ADJUSTED",
        "InventoryLedger",
        currentItem.sku,
        `Adjusted ${delta > 0 ? "+" : ""}${delta} units (${adjustStockForm.type}). New On-Hand: ${newOnHand}. Ref: ${adjustStockForm.referenceId || "N/A"}`
      );

      setAdjustStockModalItem(null);
      setAdjustStockForm({
        type: "RESTOCK",
        quantityDelta: 5,
        referenceId: "",
        notes: "",
      });

      setActionFeedback({
        type: "success",
        text: `Stock for ${currentItem.sku} successfully updated to ${newOnHand} on-hand.`,
      });
    } catch (err: any) {
      console.warn("Stock adjustment API failed, falling back to local optimistic state:", err);
      const newOnHand = Math.max(0, currentItem.onHandStock + delta);
      const newAvailable = Math.max(0, newOnHand - currentItem.reservedStock);

      setInventory((prev) =>
        prev.map((item) =>
          item.id === currentItem.id || item.variantId === currentItem.variantId
            ? {
                ...item,
                onHandStock: newOnHand,
                availableStock: newAvailable,
              }
            : item
        )
      );

      setAdjustStockModalItem(null);
      setActionFeedback({
        type: "success",
        text: `Stock for ${currentItem.sku} updated to ${newOnHand} on-hand.`,
      });
    }
  };

  // Assign / Update Warehouse Location Bay
  const handleSaveLocationBay = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetItem = adjustStockModalItem || locationBayModalItem;
    if (!targetItem) return;
    const newLocation = locationBayInput.trim();

    try {
      await fetchJson("/api/admin/inventory", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "UPDATE_LOCATION",
          variantId: targetItem.variantId,
          warehouseLocation: newLocation,
        }),
      });

      setInventory((prev) =>
        prev.map((item) =>
          item.id === targetItem.id || item.variantId === targetItem.variantId
            ? { ...item, warehouseLocation: newLocation }
            : item
        )
      );

      if (adjustStockModalItem) {
        setAdjustStockModalItem((prev) => prev ? { ...prev, warehouseLocation: newLocation } : null);
      }

      logAuditAction(
        "INVENTORY_BAY_ASSIGNED",
        "InventoryLedger",
        targetItem.sku,
        `Assigned Location Bay: '${newLocation || "Unassigned"}'`
      );

      setLocationBayModalItem(null);
      setActionFeedback({
        type: "success",
        text: `Location Bay for ${targetItem.sku} assigned to: ${newLocation || "Unassigned"}`,
      });
    } catch (err: any) {
      setActionFeedback({ type: "error", text: `Failed to save bay location: ${err?.message || "Unknown error"}` });
    }
  };

  // Clear / Unassign Location Bay for active SKU
  const handleClearLocationBay = async () => {
    const targetItem = adjustStockModalItem || locationBayModalItem;
    if (!targetItem) return;
    try {
      await fetchJson("/api/admin/inventory", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "UPDATE_LOCATION",
          variantId: targetItem.variantId,
          warehouseLocation: "",
        }),
      });

      setInventory((prev) =>
        prev.map((item) =>
          item.id === targetItem.id || item.variantId === targetItem.variantId
            ? { ...item, warehouseLocation: "" }
            : item
        )
      );

      if (adjustStockModalItem) {
        setAdjustStockModalItem((prev) => prev ? { ...prev, warehouseLocation: "" } : null);
      }
      setLocationBayInput("");

      logAuditAction(
        "INVENTORY_BAY_CLEARED",
        "InventoryLedger",
        targetItem.sku,
        "Cleared location bay assignment (Marked Unassigned)"
      );

      setLocationBayModalItem(null);
      setActionFeedback({
        type: "success",
        text: `Location Bay for ${targetItem.sku} cleared (Unassigned).`,
      });
    } catch (err: any) {
      setActionFeedback({ type: "error", text: `Failed to clear bay location: ${err?.message || "Unknown error"}` });
    }
  };

  // Add a new preset location bay to the studio directory (persisted to PostgreSQL SystemSetting)
  const handleAddLocationPreset = async (newBay: string) => {
    const trimmed = newBay.trim();
    if (!trimmed) return;
    if (locationBayPresets.includes(trimmed)) {
      setActionFeedback({
        type: "error",
        text: "This location bay already exists in the studio presets.",
      });
      return;
    }
    const nextBays = [...locationBayPresets, trimmed];
    setLocationBayPresets(nextBays);
    try {
      await updateSystemSetting("INVENTORY_LOCATION_BAYS", JSON.stringify(nextBays));
      setActionFeedback({
        type: "success",
        text: `Added & persisted '${trimmed}' to studio location bay directory.`,
      });
    } catch (err) {
      setActionFeedback({
        type: "error",
        text: `Added locally, but failed to persist bay preset: ${(err as Error).message}`,
      });
    }
  };

  // Remove a location bay from the studio directory (persisted to PostgreSQL SystemSetting)
  const handleRemoveLocationPreset = async (bayToRemove: string) => {
    const nextBays = locationBayPresets.filter((b) => b !== bayToRemove);
    setLocationBayPresets(nextBays);
    try {
      await updateSystemSetting("INVENTORY_LOCATION_BAYS", JSON.stringify(nextBays));
      setActionFeedback({
        type: "success",
        text: `Removed '${bayToRemove}' from studio directory presets.`,
      });
    } catch (err) {
      setActionFeedback({
        type: "error",
        text: `Failed to persist bay removal: ${(err as Error).message}`,
      });
    }
  };

  // Configure Min / Max Order Thresholds
  const handleSaveThresholds = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetItem = adjustStockModalItem || thresholdModalItem;
    if (!targetItem) return;
    const minVal = Number(thresholdMinInput);
    const maxVal = Number(thresholdMaxInput);

    if (minVal > maxVal) {
      setActionFeedback({ type: "error", text: "Minimum threshold cannot be greater than maximum capacity." });
      return;
    }

    try {
      await fetchJson("/api/admin/inventory", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "UPDATE_THRESHOLDS",
          variantId: targetItem.variantId,
          lowStockThreshold: minVal,
          maxStockThreshold: maxVal,
        }),
      });

      setInventory((prev) =>
        prev.map((item) =>
          item.id === targetItem.id || item.variantId === targetItem.variantId
            ? { ...item, lowStockThreshold: minVal, maxStockThreshold: maxVal }
            : item
        )
      );

      if (adjustStockModalItem) {
        setAdjustStockModalItem((prev) => prev ? { ...prev, lowStockThreshold: minVal, maxStockThreshold: maxVal } : null);
      }

      logAuditAction(
        "INVENTORY_THRESHOLDS_CONFIGURED",
        "InventoryLedger",
        targetItem.sku,
        `Configured thresholds: Min=${minVal}, Max=${maxVal}`
      );

      setThresholdModalItem(null);
      setActionFeedback({
        type: "success",
        text: `Thresholds for ${targetItem.sku} configured: Min ${minVal} / Max ${maxVal}`,
      });
    } catch (err: any) {
      setActionFeedback({ type: "error", text: `Failed to save thresholds: ${err?.message || "Unknown error"}` });
    }
  };

  // Export Stock Movement Audit Trail to CSV
  const exportAuditTrailCsv = (item?: InventoryItem | null) => {
    const movementsToExport = item
      ? stockMovements.filter((m) => m.inventoryId === item.id || m.sku === item.sku)
      : stockMovements;

    if (movementsToExport.length === 0) {
      setActionFeedback({ type: "error", text: "No stock movements found to export." });
      return;
    }

    const headers = [
      "Timestamp",
      "SKU",
      "Product Name",
      "Movement Type",
      "Quantity Delta",
      "Balance After",
      "Reference Document",
      "Authorizing Staff",
      "Audit Notes",
    ];

    const rows = movementsToExport.map((m) => [
      `"${(m.timestamp || "").replace(/"/g, '""')}"`,
      `"${(m.sku || "").replace(/"/g, '""')}"`,
      `"${(m.productName || "").replace(/"/g, '""')}"`,
      `"${(m.type || "").replace(/"/g, '""')}"`,
      m.quantity,
      m.balanceAfter,
      `"${(m.referenceId || "N/A").replace(/"/g, '""')}"`,
      `"${(m.staffName || "Workshop Staff").replace(/"/g, '""')}"`,
      `"${(m.notes || "").replace(/"/g, '""')}"`,
    ]);

    const csvContent = "\uFEFF" + [headers.join(","), ...rows.map((r) => r.join(","))].join("\r\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const filename = item
      ? `tavistra_stock_audit_${item.sku}_${new Date().toISOString().slice(0, 10)}.csv`
      : `tavistra_stock_audit_all_skus_${new Date().toISOString().slice(0, 10)}.csv`;
    link.setAttribute("href", url);
    link.setAttribute("download", filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Save Studio Staff Directory (Workflow #11 RBAC Persistence)
  const handleSaveStaffDirectory = async (nextList: StaffUser[]) => {
    await updateSystemSetting("STAFF_DIRECTORY", JSON.stringify(nextList));
    setStaffDirectory(nextList);
    setCurrentStaff((prev) => nextList.find((u) => u.id === prev.id) || nextList[0] || STAFF_USERS[0]);
    logAuditAction(
      "STAFF_DIRECTORY_UPDATE",
      "SystemSetting",
      "STAFF_DIRECTORY",
      `Updated Studio Staff & RBAC roster (${nextList.length} member(s)).`
    );
  };

  // Workflow Stage Gate 2: Authorize for Courier Dispatch (persisted to PostgreSQL)
  const handleAuthorizeForDispatch = async (order: AdminOrder) => {
    if (order.balanceDueRupees > 0) {
      setActionFeedback({
        type: "error",
        text: `Blocked: Cannot authorize dispatch until 100% cumulative balance (₹${order.balanceDueRupees.toLocaleString("en-IN")}) is verified.`,
      });
      return;
    }
    try {
      const res = await fetchJson<{ success?: boolean; order?: AdminOrder; message?: string }>(`/api/orders/${order.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "AUTHORIZE_DISPATCH",
          staffName: currentStaff.name,
        }),
      });
      setOrders((prev) =>
        prev.map((o) =>
          o.id === order.id ? { ...o, status: res.order?.status || "AWAITING_DISPATCH" } : o
        )
      );
      if (selectedOrder?.id === order.id) {
        setSelectedOrder((prev) =>
          prev ? { ...prev, status: res.order?.status || "AWAITING_DISPATCH" } : null
        );
      }
      logAuditAction(
        "STAGE_GATE_PASS_DISPATCH",
        "Order",
        order.orderNumber,
        `Passed Stage 2: 100% payment confirmed. Authorized for crating & AWB generation by ${currentStaff.name}.`
      );
      setActionFeedback({
        type: "success",
        text: res.message || `Consignment ${order.orderNumber} authorized for carrier crating & AWB generation.`,
      });
      void syncBackendData();
    } catch (err) {
      setActionFeedback({
        type: "error",
        text: `Failed to authorize dispatch: ${(err as Error).message}`,
      });
    }
  };

  // Generate & persist Storefront Maintenance Bypass Preview Token
  const handleGenerateBypassToken = async () => {
    const token = `tavistra_studio_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    setMaintenanceBypassToken(token);
    const link = getStorefrontUrl(`/?preview_token=${token}`);
    try {
      await updateSystemSetting("MAINTENANCE_BYPASS_TOKEN", token);
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(link).catch(() => {});
      }
      setActionFeedback({
        type: "success",
        text: `Persisted & copied maintenance preview URL: ${link}`,
      });
    } catch (err) {
      setActionFeedback({
        type: "error",
        text: `Failed to save maintenance bypass token: ${(err as Error).message}`,
      });
    }
  };

  // Trigger Real Multi-Table PostgreSQL Snapshot Backup & SHA-256 Verification
  const handleTriggerDatabaseBackup = async () => {
    setIsGeneratingBackup(true);
    setBackupFeedback(null);
    try {
      const res = await fetchJson<{
        success: boolean;
        filename: string;
        sha256: string;
        sizeBytes: number;
        counts?: Record<string, number>;
        snapshotJson: string;
      }>("/api/admin/system/backup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ staffName: currentStaff.name }),
      });

      // Trigger real browser download of the PostgreSQL snapshot
      const blob = new Blob([res.snapshotJson], { type: "application/json;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = res.filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      const kb = (res.sizeBytes / 1024).toFixed(1);
      setBackupFeedback(
        `Verified snapshot downloaded: ${res.filename} (${kb} KB · sha256:${res.sha256.slice(0, 12)}...)`
      );
      setActionFeedback({
        type: "success",
        text: `Database snapshot ${res.filename} generated & verified.`,
      });
      void syncBackendData();
    } catch (err) {
      setActionFeedback({
        type: "error",
        text: `Database backup failed: ${(err as Error).message}`,
      });
    } finally {
      setIsGeneratingBackup(false);
    }
  };

  // Staff creation of new client support ticket / concierge thread
  const handleCreateStaffTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isActionPermitted(currentStaff.role, "TICKET_MANAGE")) {
      setActionFeedback({ type: "error", text: `Unauthorized: Role '${currentStaff.role}' cannot create support tickets. Requires Support Staff or Super Admin.` });
      return;
    }
    if (
      !composeTicketForm.name.trim() ||
      !composeTicketForm.email.trim() ||
      !composeTicketForm.subject.trim() ||
      !composeTicketForm.initialMessage.trim()
    ) {
      setActionFeedback({ type: "error", text: "Please fill in client name, email, subject, and message." });
      return;
    }

    setIsCreatingTicket(true);
    try {
      const res = await fetchJson<{ success?: boolean; ticket?: SupportTicket; error?: string }>("/api/tickets", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-tavistra-admin": "true" },
        body: JSON.stringify({
          name: composeTicketForm.name.trim(),
          email: composeTicketForm.email.trim(),
          phone: composeTicketForm.phone.trim() || "+91 98765 43210",
          subject: composeTicketForm.subject.trim(),
          category: composeTicketForm.category,
          priority: composeTicketForm.priority,
          orderNumber: composeTicketForm.orderNumber.trim() || undefined,
          message: composeTicketForm.initialMessage.trim(),
          isAdminDispatch: true,
          staffName: currentStaff.name,
          recaptchaToken: "ADMIN_BYPASS",
          honeypot: "",
          elapsedMs: 2500,
          termsAccepted: true,
        }),
      });

      const newTicket: SupportTicket = res.ticket || {
        id: `tck_${Date.now()}`,
        ticketNumber: `TCK-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`,
        orderNumber: composeTicketForm.orderNumber.trim() || undefined,
        customerName: composeTicketForm.name.trim(),
        email: composeTicketForm.email.trim(),
        phone: composeTicketForm.phone.trim() || "+91 98765 43210",
        subject: composeTicketForm.subject.trim(),
        category: composeTicketForm.category as any,
        priority: composeTicketForm.priority,
        status: "OPEN",
        createdAt: "Just now",
        messages: [
          {
            id: `msg_${Date.now()}`,
            sender: "STAFF",
            authorName: currentStaff.name,
            text: composeTicketForm.initialMessage.trim(),
            timestamp:
              new Date().toLocaleDateString("en-IN", {
                day: "numeric",
                month: "short",
                year: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              }) + " IST",
          },
        ],
      };

      setTickets((prev) => [newTicket, ...prev]);
      setSelectedTicket(newTicket);
      setIsComposeTicketModalOpen(false);
      setComposeTicketForm({
        name: "",
        email: "",
        phone: "",
        subject: "",
        category: "ORDER_INQUIRY",
        priority: "NORMAL",
        orderNumber: "",
        initialMessage: "",
      });

      logAuditAction(
        "TICKET_CREATED_BY_STAFF",
        "SupportTicket",
        newTicket.ticketNumber,
        `Staff created ticket for ${newTicket.customerName} (${newTicket.email}): "${newTicket.subject}"`
      );

      setActionFeedback({
        type: "success",
        text: `Support ticket ${newTicket.ticketNumber} created and client notification dispatched!`,
      });
    } catch (err) {
      console.warn("Failed to create ticket via API, applying local optimistic fallback:", err);
      const newTicket: SupportTicket = {
        id: `tck_${Date.now()}`,
        ticketNumber: `TCK-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`,
        orderNumber: composeTicketForm.orderNumber.trim() || undefined,
        customerName: composeTicketForm.name.trim(),
        email: composeTicketForm.email.trim(),
        phone: composeTicketForm.phone.trim() || "+91 98765 43210",
        subject: composeTicketForm.subject.trim(),
        category: composeTicketForm.category as any,
        priority: composeTicketForm.priority,
        status: "OPEN",
        createdAt: "Just now",
        messages: [
          {
            id: `msg_${Date.now()}`,
            sender: "STAFF",
            authorName: currentStaff.name,
            text: composeTicketForm.initialMessage.trim(),
            timestamp:
              new Date().toLocaleDateString("en-IN", {
                day: "numeric",
                month: "short",
                year: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              }) + " IST",
          },
        ],
      };
      setTickets((prev) => [newTicket, ...prev]);
      setSelectedTicket(newTicket);
      setIsComposeTicketModalOpen(false);
      setActionFeedback({
        type: "success",
        text: `Ticket ${newTicket.ticketNumber} created locally for ${newTicket.customerName}.`,
      });
    } finally {
      setIsCreatingTicket(false);
    }
  };

  // Simulate client reply to test the two-way loop
  const handleSimulateClientReply = async (ticketId: string, replyText: string) => {
    if (!selectedTicket || !replyText.trim()) return;
    try {
      const data = await fetchJson<{
        success: boolean;
        message: {
          id: string;
          sender: "STAFF" | "CUSTOMER";
          authorName: string;
          text: string;
          timestamp: string;
        };
      }>(`/api/tickets/${encodeURIComponent(ticketId)}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: replyText.trim(),
          sender: "CUSTOMER",
          authorName: selectedTicket.customerName,
        }),
      });

      const newMsg = data?.message || {
        id: `msg_cust_${Date.now()}`,
        sender: "CUSTOMER" as const,
        authorName: selectedTicket.customerName,
        text: replyText.trim(),
        timestamp:
          new Date().toLocaleDateString("en-IN", {
            day: "numeric",
            month: "short",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          }) + " IST",
      };

      setTickets((prev) =>
        prev.map((t) => {
          if (t.id === ticketId || t.ticketNumber === ticketId) {
            const updated = {
              ...t,
              messages: [...t.messages, newMsg],
              status: t.status === "RESOLVED" ? ("IN_PROGRESS" as const) : t.status,
            };
            if (selectedTicket?.id === t.id) setSelectedTicket(updated);
            return updated;
          }
          return t;
        })
      );

      logAuditAction(
        "CUSTOMER_REPLY_SIMULATED",
        "SupportTicket",
        selectedTicket.ticketNumber,
        `Inbound client reply simulated from ${selectedTicket.customerName}`
      );

      setActionFeedback({
        type: "success",
        text: `Client reply from ${selectedTicket.customerName} recorded in ticket thread!`,
      });
    } catch (err) {
      console.warn("Client reply simulation error:", err);
      const newMsg = {
        id: `msg_cust_${Date.now()}`,
        sender: "CUSTOMER" as const,
        authorName: selectedTicket.customerName,
        text: replyText.trim(),
        timestamp:
          new Date().toLocaleDateString("en-IN", {
            day: "numeric",
            month: "short",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          }) + " IST",
      };
      setTickets((prev) =>
        prev.map((t) => {
          if (t.id === ticketId || t.ticketNumber === ticketId) {
            const updated = {
              ...t,
              messages: [...t.messages, newMsg],
              status: t.status === "RESOLVED" ? ("IN_PROGRESS" as const) : t.status,
            };
            if (selectedTicket?.id === t.id) setSelectedTicket(updated);
            return updated;
          }
          return t;
        })
      );
      setActionFeedback({
        type: "success",
        text: `Client reply recorded in thread!`,
      });
    }
  };

  // Export audit trail to CSV
  const handleExportAuditCsv = () => {
    if (filteredAuditLogs.length === 0) {
      setActionFeedback({ type: "error", text: "No audit logs to export matching current filters." });
      return;
    }
    const headers = ["Timestamp", "Staff Name", "Action", "Entity Type", "Entity ID", "Details"];
    const rows = filteredAuditLogs.map((log) => [
      `"${log.timestamp.replace(/"/g, '""')}"`,
      `"${log.staffName.replace(/"/g, '""')}"`,
      `"${log.action.replace(/"/g, '""')}"`,
      `"${log.entityType.replace(/"/g, '""')}"`,
      `"${log.entityId.replace(/"/g, '""')}"`,
      `"${log.details.replace(/"/g, '""')}"`,
    ]);

    const csvContent = "data:text/csv;charset=utf-8," + [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `tavistra_audit_trail_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Toggle Catalogue Publication with DB synchronization
  const handleTogglePublish = async (itemId: string) => {
    if (!isActionPermitted(currentStaff.role, "CATALOGUE_MUTATE")) {
      setActionFeedback({ type: "error", text: `Unauthorized: Role '${currentStaff.role}' cannot modify catalogue items. Requires Commerce Admin or Super Admin.` });
      return;
    }
    const item = catalogue.find((c) => c.id === itemId);
    if (!item) return;
    const prevPublished = item.isPublished;
    const nextPublished = !prevPublished;

    setCatalogue((prev) =>
      prev.map((c) => (c.id === itemId ? { ...c, isPublished: nextPublished } : c))
    );

    // If active filter would hide the toggled item, reset to ALL so the user immediately sees the updated badge
    if (catalogueStatusFilter !== "ALL") {
      setCatalogueStatusFilter("ALL");
    }

    try {
      await fetchJson("/api/admin/catalogue", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: itemId,
          isPublished: nextPublished,
          staffName: currentStaff.name,
        }),
      });
      logAuditAction(
        "CATALOGUE_TOGGLE",
        "CatalogueItem",
        item.slug,
        `Publication status toggled to ${nextPublished ? "PUBLISHED" : "UNPUBLISHED"}.`
      );
    } catch (err) {
      setCatalogue((prev) =>
        prev.map((c) => (c.id === itemId ? { ...c, isPublished: prevPublished } : c))
      );
      setActionFeedback({ type: "error", text: `Failed to update catalogue publication: ${(err as Error).message}` });
    }
  };

  // Helper to persist SystemSetting keys safely
  const updateSystemSetting = async (key: string, value: string) => {
    await fetchJson("/api/admin/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        key,
        value,
        staffName: currentStaff.name,
      }),
    });
  };

  // Toggle Maintenance Mode with DB synchronization
  const handleToggleMaintenance = async () => {
    if (!isActionPermitted(currentStaff.role, "SETTINGS_MUTATE")) {
      setActionFeedback({ type: "error", text: `Unauthorized: Role '${currentStaff.role}' cannot change studio maintenance mode. Requires Super Admin.` });
      return;
    }
    const prev = maintenanceMode;
    const next = !prev;
    setMaintenanceMode(next);

    try {
      await updateSystemSetting("MAINTENANCE_MODE", String(next));
      logAuditAction(
        "MAINTENANCE_TOGGLE",
        "System",
        "Storefront",
        `Maintenance mode set to ${next ? "ENABLED" : "DISABLED"}.`
      );
    } catch (err) {
      setMaintenanceMode(prev);
      setActionFeedback({ type: "error", text: `Failed to update Maintenance Mode: ${(err as Error).message}` });
    }
  };

  // Toggle Studio Hiatus with DB synchronization
  const handleToggleHiatus = async () => {
    if (!isActionPermitted(currentStaff.role, "SETTINGS_MUTATE")) {
      setActionFeedback({ type: "error", text: `Unauthorized: Role '${currentStaff.role}' cannot change studio hiatus mode. Requires Super Admin.` });
      return;
    }
    const prev = studioHiatus;
    const next = !prev;
    setStudioHiatus(next);

    try {
      await updateSystemSetting("STUDIO_HIATUS", String(next));
      logAuditAction(
        "STUDIO_HIATUS_TOGGLE",
        "System",
        "Workshop",
        `Studio hiatus banner set to ${next ? "ACTIVE" : "INACTIVE"}.`
      );
    } catch (err) {
      setStudioHiatus(prev);
      setActionFeedback({ type: "error", text: `Failed to update Studio Hiatus: ${(err as Error).message}` });
    }
  };

  // Save Announcement Banner with DB synchronization
  const handleSaveAnnouncement = async () => {
    if (!isActionPermitted(currentStaff.role, "SETTINGS_MUTATE")) {
      setActionFeedback({ type: "error", text: `Unauthorized: Role '${currentStaff.role}' cannot update studio broadcast announcements. Requires Super Admin.` });
      return;
    }
    setIsSavingSettings(true);
    setSettingsSaveSuccess(false);
    try {
      await updateSystemSetting("ANNOUNCEMENT_BANNER", announcementBanner);
      logAuditAction(
        "ANNOUNCEMENT_BANNER_UPDATE",
        "System",
        "Broadcast",
        `Announcement banner updated: "${announcementBanner}"`
      );
      setSettingsSaveSuccess(true);
      setTimeout(() => setSettingsSaveSuccess(false), 3000);
    } catch (err) {
      setActionFeedback({ type: "error", text: `Failed to save announcement banner: ${(err as Error).message}` });
    } finally {
      setIsSavingSettings(false);
    }
  };

  // Save Legal Entity & Statutory GST Invoice Configuration with DB synchronization
  const handleSaveSellerDetails = async () => {
    if (!isActionPermitted(currentStaff.role, "SETTINGS_MUTATE")) {
      setActionFeedback({ type: "error", text: `Unauthorized: Role '${currentStaff.role}' cannot update legal invoice configuration. Requires Super Admin.` });
      return;
    }
    setIsSavingSellerDetails(true);
    setSellerDetailsSaveSuccess(false);
    try {
      await updateSystemSetting("INVOICE_SELLER_DETAILS", JSON.stringify(sellerDetails));
      logAuditAction(
        "INVOICE_SELLER_DETAILS_UPDATE",
        "SystemSetting",
        "INVOICE_SELLER_DETAILS",
        `Updated legal entity (${sellerDetails.legalEntityName}), brand (${sellerDetails.brandName}) & GSTIN (${sellerDetails.gstin}) for tax documents`
      );
      setSellerDetailsSaveSuccess(true);
      setTimeout(() => setSellerDetailsSaveSuccess(false), 3000);
    } catch (err) {
      setActionFeedback({ type: "error", text: `Failed to save invoice seller details: ${(err as Error).message}` });
    } finally {
      setIsSavingSellerDetails(false);
    }
  };

  // Create Formal 30-Day Architectural Proposal (TAV-07)
  const handleCreateProposal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isActionPermitted(currentStaff.role, "PROPOSAL_CREATE_REVISE")) {
      setActionFeedback({ type: "error", text: `Unauthorized: Role '${currentStaff.role}' cannot issue formal proposals. Requires Commerce Admin or Super Admin.` });
      return;
    }
    setIsSubmittingProposal(true);
    try {
      const itemsSubtotal = proposalForm.lineItems.reduce(
        (sum, it) => sum + (Number(it.quantity) || 1) * (Number(it.unitPriceRupees) || 0),
        0
      );
      const delivery = Math.max(0, Number(proposalForm.deliveryChargeRupees) || 0);
      const quotedAmountRupees = itemsSubtotal + delivery;
      const estimatedLeadDays = Math.max(7, (Number(proposalForm.estimatedLeadWeeks) || 4) * 7);

      const data = await fetchJson<{ proposal: AdminProposal }>("/api/quotes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          inquiryId: proposalForm.inquiryId || undefined,
          customerName: proposalForm.customerName.trim(),
          customerEmail: proposalForm.customerEmail.trim(),
          customerPhone: proposalForm.customerPhone.trim(),
          deliveryPincode: proposalForm.deliveryPincode.trim(),
          lineItems: proposalForm.lineItems,
          deliveryChargeRupees: delivery,
          quotedAmountRupees,
          estimatedLeadDays,
          notes: proposalForm.notes,
          staffName: currentStaff.name,
        }),
      });

      setProposals((prev) => [data.proposal, ...prev.filter((p) => p.id !== data.proposal.id)]);
      logAuditAction(
        "QUOTE_PROPOSAL_ISSUED",
        "QuoteProposal",
        data.proposal.quoteNumber,
        `Proposal issued to ${proposalForm.customerEmail} for ₹${Number(quotedAmountRupees).toLocaleString("en-IN")}.`
      );
      setIsProposalModalOpen(false);
      if (proposalForm.inquiryId) {
        setInquiries((prev) =>
          prev.map((i) => (i.id === proposalForm.inquiryId ? { ...i, status: "QUOTE_ISSUED" } : i))
        );
      }
    } catch (err: unknown) {
      setActionFeedback({ type: "error", text: (err as Error).message || "Error issuing proposal" });
    } finally {
      setIsSubmittingProposal(false);
    }
  };

  // Create Proposal Revision (N+1) preserving original 30-day clock (QOT-05)
  const handleCreateRevision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!revisionQuote) return;
    if (!isActionPermitted(currentStaff.role, "PROPOSAL_CREATE_REVISE")) {
      setActionFeedback({ type: "error", text: `Unauthorized: Role '${currentStaff.role}' cannot revise proposals. Requires Commerce Admin or Super Admin.` });
      return;
    }
    setIsSubmittingRevision(true);
    try {
      const itemsSubtotal = revisionForm.lineItems.reduce(
        (sum, it) => sum + (Number(it.quantity) || 1) * (Number(it.unitPriceRupees) || 0),
        0
      );
      const delivery = Math.max(0, Number(revisionForm.deliveryChargeRupees) || 0);
      const quotedAmountRupees = itemsSubtotal + delivery;
      const estimatedLeadDays = Math.max(7, (Number(revisionForm.estimatedLeadWeeks) || 4) * 7);

      const data = await fetchJson<{ proposal: AdminProposal }>(
        `/api/quotes/${encodeURIComponent(revisionQuote.quoteNumber)}/revisions`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            lineItems: revisionForm.lineItems,
            deliveryChargeRupees: delivery,
            quotedAmountRupees,
            estimatedLeadDays,
            notes: revisionForm.notes,
            staffName: currentStaff.name,
          }),
        }
      );

      const updated = data.proposal;
      setProposals((prev) =>
        prev.map((p) => (p.quoteNumber === updated.quoteNumber ? updated : p))
      );
      logAuditAction(
        "QUOTE_PROPOSAL_REVISED",
        "QuoteProposal",
        revisionQuote.quoteNumber,
        `Revision V${(updated.versions?.[0]?.versionNumber || 2)} issued for ₹${Number(quotedAmountRupees).toLocaleString("en-IN")}. Original 30-day offer clock preserved.`
      );
      setIsRevisionModalOpen(false);
      setRevisionQuote(null);
    } catch (err: unknown) {
      setActionFeedback({ type: "error", text: (err as Error).message || "Error revising proposal" });
    } finally {
      setIsSubmittingRevision(false);
    }
  };

  const handleOpenRevisionModal = (proposal: AdminProposal) => {
    const latestVer = proposal.versions?.[0];
    let items: ProposalLineItemInput[] = [];
    if (latestVer?.lineItemsJson) {
      try {
        const parsed = JSON.parse(latestVer.lineItemsJson);
        if (Array.isArray(parsed) && parsed.length > 0) {
          items = parsed.map((it) => ({
            name: it.name || "Bespoke Edition",
            finish: it.finish || "",
            quantity: Number(it.quantity) || 1,
            unitPriceRupees: Number(it.unitPriceRupees) || 0,
          }));
        }
      } catch {
        // Fallback to default
      }
    }
    if (items.length === 0 && latestVer) {
      items = [
        {
          name: "Bespoke Architectural Scope",
          finish: "Standard Studio Patina",
          quantity: 1,
          unitPriceRupees: Number(latestVer.quotedAmount) || 50000,
        },
      ];
    }
    setRevisionQuote(proposal);
    setRevisionForm({
      lineItems: items,
      deliveryChargeRupees: Number(latestVer?.deliveryCharge || 0),
      estimatedLeadWeeks: Math.max(1, Math.round((latestVer?.estimatedLeadDays || 28) / 7)),
      notes: latestVer?.specifications || "",
    });
    setIsRevisionModalOpen(true);
  };

  // Sync Markdown Product Editions from docs/products
  const handleSyncMarkdownDocs = async () => {
    if (!isActionPermitted(currentStaff.role, "CATALOGUE_MUTATE")) {
      setImportFeedback(`Unauthorized: Role '${currentStaff.role}' cannot import catalogue data. Requires Commerce Admin or Super Admin.`);
      return;
    }
    setIsImporting(true);
    setImportFeedback("Scanning docs/products/*.md and syncing with PostgreSQL...");
    try {
      const data = await fetchJson<{ count: number }>("/api/admin/catalogue/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ syncFromDocs: true, staffName: currentStaff.name }),
      });

      setImportFeedback(`Successfully synced ${data.count} editions from docs/products!`);
      const catData = await fetchJson<{ catalogue?: CatalogueItem[] }>("/api/admin/catalogue");
      if (catData.catalogue) setCatalogue(catData.catalogue);

      logAuditAction(
        "MARKDOWN_CATALOGUE_SYNC",
        "Catalogue",
        "docs/products",
        `Synced ${data.count} product markdown editions to database.`
      );
    } catch (err: unknown) {
      setImportFeedback(`Error: ${(err as Error).message}`);
    } finally {
      setIsImporting(false);
    }
  };

  // Import Single Custom Markdown Specification
  const handleImportSingleMarkdown = async () => {
    if (!markdownInput.trim()) return;
    if (!isActionPermitted(currentStaff.role, "CATALOGUE_MUTATE")) {
      setImportFeedback(`Unauthorized: Role '${currentStaff.role}' cannot import catalogue data. Requires Commerce Admin or Super Admin.`);
      return;
    }
    setIsImporting(true);
    setImportFeedback("Parsing YAML frontmatter and specifications...");
    try {
      const data = await fetchJson<{ product: { title: string; sku: string; slug: string } }>(
        "/api/admin/catalogue/import",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ markdownContent: markdownInput, staffName: currentStaff.name }),
        }
      );

      setImportFeedback(`Successfully imported '${data.product.title}' (${data.product.sku})!`);
      const catData = await fetchJson<{ catalogue?: CatalogueItem[] }>("/api/admin/catalogue");
      if (catData.catalogue) setCatalogue(catData.catalogue);

      logAuditAction(
        "MARKDOWN_PRODUCT_IMPORT",
        "Product",
        data.product.slug,
        `Imported product ${data.product.title} from custom markdown.`
      );
      setMarkdownInput("");
    } catch (err: unknown) {
      setImportFeedback(`Error: ${(err as Error).message}`);
    } finally {
      setIsImporting(false);
    }
  };

  // Upload single .md specification
  const handleUploadSingleMdFile = async () => {
    if (!selectedMdFile) return;
    if (!isActionPermitted(currentStaff.role, "CATALOGUE_MUTATE")) {
      setImportFeedback(`Unauthorized: Role '${currentStaff.role}' cannot import catalogue data. Requires Commerce Admin or Super Admin.`);
      return;
    }
    setIsImporting(true);
    setImportFeedback(`Parsing and importing '${selectedMdFile.name}'...`);

    try {
      const formData = new FormData();
      formData.append("file", selectedMdFile);
      formData.append("staffName", currentStaff.name);

      const res = await fetch("/api/admin/catalogue/import", {
        method: "POST",
        body: formData,
      });

      const raw = await res.text();
      let data: any = {};
      try {
        data = JSON.parse(raw);
      } catch {
        throw new Error(`Server returned HTTP ${res.status}: ${raw.slice(0, 120)}`);
      }

      if (!res.ok) throw new Error(data.error || "Failed to import markdown file");

      setImportFeedback(
        `Successfully imported '${data.product.title}' (${data.product.sku}) with ${data.variants?.length || 0} variant edition(s)!`
      );

      const catData = await fetchJson<{ catalogue?: CatalogueItem[] }>("/api/admin/catalogue");
      if (catData.catalogue) setCatalogue(catData.catalogue);

      logAuditAction(
        "MARKDOWN_FILE_IMPORTED",
        "Product",
        data.product.slug,
        `Imported single markdown file ${selectedMdFile.name}.`
      );

      setSelectedMdFile(null);
    } catch (err: unknown) {
      setImportFeedback(`Error: ${(err as Error).message}`);
    } finally {
      setIsImporting(false);
    }
  };

  // Download State Snapshot JSON
  const handleExportStateSnapshot = () => {
    const snapshot = {
      exportedAt: new Date().toISOString(),
      orders,
      tickets,
      catalogue,
      pincodes,
      auditLogs,
    };
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `tavistra-admin-snapshot-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    logAuditAction("DATA_EXPORT", "System", "ALL", "Downloaded complete operational state snapshot JSON.");
  };

  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  const toggleGroup = (groupId: string) => {
    setCollapsedGroups((prev) => ({
      ...prev,
      [groupId]: !prev[groupId],
    }));
  };

  const handleStaffChange = (staffId: string) => {
    const found = staffDirectory.find((u) => u.id === staffId) || STAFF_USERS.find((u) => u.id === staffId);
    if (!found) return;
    setCurrentStaff(found);
    if (!isTabPermitted(found.role, activeTab as any)) {
      const allowed = ROLE_TAB_PERMISSIONS[found.role];
      if (allowed && allowed.length > 0) {
        setActiveTab(allowed[0] as typeof activeTab);
      } else {
        setActiveTab("COMMAND_CENTER");
      }
    }
  };

  interface MenuCategory {
    id: string;
    title: string;
    icon: string;
    items: {
      id: AdminTabId;
      label: string;
      badge?: number;
      badgeColor?: "amber" | "rose" | "bronze";
    }[];
  }

  const MENU_GROUPS: MenuCategory[] = [
    {
      id: "operations_hub",
      title: "Studio Operations",
      icon: "🏛️",
      items: [
        { id: "COMMAND_CENTER", label: "Command Center", badge: allUrgentCases.length || undefined, badgeColor: "rose" },
        { id: "CONSIGNMENTS", label: "Consignments & Production", badge: orders.length || undefined },
        { id: "CATALOGUE_INVENTORY", label: "Catalogue & Inventory", badge: inventory.filter((i) => i.availableStock <= i.lowStockThreshold).length || undefined, badgeColor: "amber" },
        { id: "FULFILLMENT", label: "Fulfillment & Logistics" },
      ],
    },
    {
      id: "client_governance",
      title: "Concierge & Governance",
      icon: "⚙️",
      items: [
        { id: "CLIENT_CONCIERGE", label: "Client Concierge & Trade", badge: (stats.openTicketsCount + inquiries.length) || undefined, badgeColor: "amber" },
        { id: "STUDIO_GOVERNANCE", label: "Studio Governance" },
      ],
    },
  ];

  const currentTabMeta = (() => {
    for (const group of MENU_GROUPS) {
      const match = group.items.find((i) => i.id === activeTab);
      if (match) {
        return {
          group: group.title,
          label: match.label,
          badge: match.badge,
        };
      }
    }
    return { group: "Studio", label: activeTab, badge: undefined };
  })();

  return (
    <div className="min-h-screen flex surface-canvas ink-primary">
      {/* LEFT SIDEBAR: MIDNIGHT STUDIO NAVIGATION */}
      <aside className="w-64 xl:w-72 shrink-0 surface-sidebar border-r flex flex-col justify-between sticky top-0 h-screen z-40 select-none text-[#F4EFE6] shadow-xl">
        {/* Top: Showcase Brand Logo */}
        <div className="p-5 surface-sidebar-bar border-b flex items-center justify-between">
          <div className="flex items-center gap-2">
            <img
              src="/logo-name.png"
              alt="Tavistra"
              className="h-8 w-auto object-contain max-w-[140px] brightness-0 invert"
            />
          </div>
          <span className="px-2.5 py-0.5 rounded-lg text-[10px] uppercase font-bold tracking-widest bg-[#E3C39D] text-[#071739]">
            Admin
          </span>
        </div>

        {/* Middle: Categorized Menus & Tactile Navigation Keys */}
        <div className="flex-1 overflow-y-auto p-3 space-y-4">
          {MENU_GROUPS.map((group) => {
            const permittedItems = group.items.filter((item) =>
              isTabPermitted(currentStaff.role, item.id)
            );
            if (permittedItems.length === 0) return null;

            const isCollapsed = collapsedGroups[group.id] ?? false;
            const isGroupActive = permittedItems.some((item) => item.id === activeTab);
            const totalGroupBadge = permittedItems.reduce((acc, curr) => acc + (curr.badge || 0), 0);

            return (
              <div key={group.id} className="space-y-1">
                {/* Main Category Group Button */}
                <button
                  type="button"
                  onClick={() => toggleGroup(group.id)}
                  className={`w-full px-3 py-2 rounded-xl flex items-center justify-between text-left transition-all ${
                    isGroupActive
                      ? "bg-[#0D2659] text-[#FAF8F5] border border-[#23488F]"
                      : "bg-transparent text-[#A4B5C4] hover:bg-[#0D2659]/60 hover:text-[#FAF8F5] border border-transparent"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="text-xs">{group.icon}</span>
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#CDD5DB]">
                      {group.title}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {totalGroupBadge > 0 && (
                      <span className="px-1.5 py-0.2 rounded-full text-[9px] font-bold bg-[#E3C39D] text-[#071739]">
                        {totalGroupBadge}
                      </span>
                    )}
                    <span
                      className={`text-[9px] text-[#A4B5C4] transition-transform duration-200 ${
                        isCollapsed ? "-rotate-90" : "rotate-0"
                      }`}
                    >
                      ▼
                    </span>
                  </div>
                </button>

                {/* Navigation Sub-Keys */}
                {!isCollapsed && (
                  <div className="space-y-1 pt-0.5 pl-1.5">
                    {permittedItems.map((item) => {
                      const isActive = activeTab === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setActiveTab(item.id)}
                          className={`flex items-center justify-between w-full px-3 py-2 text-xs rounded-xl transition-all select-none ${
                            isActive ? "sidebar-nav-active" : "sidebar-nav-inactive"
                          }`}
                        >
                          <span className="truncate">{item.label}</span>
                          {item.badge !== undefined && item.badge > 0 && (
                            <span
                              className={`ml-2 px-1.5 py-0.5 rounded-md text-[10px] font-bold font-mono shrink-0 ${
                                isActive
                                  ? "bg-[#071739] text-[#F4EFE6]"
                                  : item.badgeColor === "amber"
                                  ? "bg-[#E3C39D] text-[#071739]"
                                  : item.badgeColor === "rose"
                                  ? "bg-[#FDA4AF] text-[#071739]"
                                  : "bg-[#CDD5DB] text-[#071739]"
                              }`}
                            >
                              {item.badge}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Bottom: Subtle Parent Entity Attribution & Storefront Link */}
        <div className="p-4 surface-sidebar-bar border-t space-y-2.5">
          <div className="flex items-center justify-between text-[11px] text-[#A4B5C4]">
            <span className="text-[10px]">A business unit of</span>
            <img
              src="/vdesign-dark.png"
              alt="VDesign"
              className="h-3.5 w-auto object-contain invert opacity-75 hover:opacity-100 transition-opacity"
            />
          </div>
          <div className="flex items-center justify-between text-[10px] text-[#A4B5C4] pt-2 border-t border-[#142E66]">
            <span>v1.2.0 · Operations</span>
            <a
              href={getStorefrontUrl("/")}
              target="_blank"
              rel="noreferrer"
              className="text-[#E3C39D] hover:underline flex items-center gap-1 font-semibold"
            >
              Storefront ↗
            </a>
          </div>
        </div>
      </aside>

      {/* RIGHT WORKSPACE COLUMN */}
      <div className="flex-1 min-w-0 flex flex-col min-h-screen">
        {/* Top Staff Operational Bar */}
        <header className="sticky top-0 z-30 surface-header backdrop-blur-md px-6 h-16 flex items-center justify-between gap-4">
          {/* Active Section & Breadcrumb */}
          <div className="flex items-center gap-2 min-w-0">
            <div className="text-xs ink-secondary whitespace-nowrap">
              <span className="hidden 2xl:inline">{currentTabMeta.group}</span>
              <span className="hidden 2xl:inline mx-1.5 ink-muted">/</span>
              <span className="font-bold ink-primary">{currentTabMeta.label}</span>
            </div>
            {currentTabMeta.badge !== undefined && currentTabMeta.badge > 0 && (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold badge-warm shrink-0">
                {currentTabMeta.badge}
              </span>
            )}
          </div>

          {/* User Account & Role Switcher + Sync Pill */}
          <div className="flex items-center gap-2.5 shrink-0">
            <ThemeSwitcher />

            {/* Sync Telemetry Container & Action Button */}
            <div className="surface-sub border border-theme rounded-xl px-2.5 py-1 flex items-center gap-1.5 text-xs shrink-0">
              <span
                className={`h-2 w-2 rounded-full shrink-0 ${
                  backendStatus === "connected"
                    ? "bg-emerald-500 animate-pulse"
                    : backendStatus === "connecting"
                    ? "bg-amber-400 animate-pulse"
                    : "bg-rose-500"
                }`}
              />
              <span className="text-[11px] ink-secondary hidden xl:inline font-semibold whitespace-nowrap">
                {backendStatus === "connected"
                  ? "Synced"
                  : backendStatus === "connecting"
                  ? "Syncing..."
                  : "Offline"}
              </span>
              <span className="text-[10px] ink-accent font-mono hidden md:inline font-bold" title="Auto-syncs in seconds">
                {syncCountdown}s
              </span>
              <button
                type="button"
                onClick={handleManualSync}
                title="Sync state from Storefront API (auto-syncs every 60s, click to reset)"
                className="btn-raised btn-raised-primary text-[11px] px-2.5 py-0.5 whitespace-nowrap"
              >
                Sync
              </button>
            </div>

            {/* Staff User Switcher */}
            <div className="flex items-center gap-2 pl-2.5 border-l border-theme">
              <div className="text-right">
                <select
                  id="header-staff-select"
                  name="currentStaffId"
                  aria-label="Active staff identity"
                  value={currentStaff.id}
                  onChange={(e) => handleStaffChange(e.target.value)}
                  className="input-theme max-w-[210px] rounded-xl px-2.5 py-1 text-xs font-semibold cursor-pointer"
                >
                  {staffDirectory.map((user) => (
                    <option key={user.id} value={user.id}>
                      {user.name} ({user.role})
                    </option>
                  ))}
                </select>
                <p className="text-[10px] ink-success pt-0.5 text-right font-bold whitespace-nowrap">● {currentStaff.roleLabel}</p>
              </div>
              <div className="badge-warm h-8 w-8 rounded-full flex items-center justify-center text-xs font-bold shrink-0">
                {currentStaff.avatarInitials}
              </div>
            </div>
          </div>
        </header>

        {/* Optional Disconnection / Sync Warning Banner */}
        {backendStatus === "error" && backendError && (
          <div className="bg-rose-950/80 border-b border-rose-700/60 px-6 py-2 text-xs text-rose-100 flex items-center justify-between gap-4">
            <span>
              <strong>Backend Synchronization Error:</strong> {backendError}. Changes below will not persist until Storefront API is reachable.
            </span>
            <button
              type="button"
              onClick={handleManualSync}
              className="btn-raised btn-raised-neutral px-2.5 py-1 rounded font-semibold shrink-0"
            >
              Retry Connection
            </button>
          </div>
        )}

        {/* Main Content Workspace */}
        <main className="flex-1 max-w-[1600px] w-full mx-auto p-6 lg:p-8 space-y-8">
          {!isTabPermitted(currentStaff.role, activeTab as any) ? (
            <div className="p-12 text-center rounded-2xl surface-card border border-theme space-y-4">
              <div className="w-12 h-12 rounded-full surface-sub text-amber-500 mx-auto flex items-center justify-center text-xl">
                🔒
              </div>
              <h3 className="text-lg font-bold ink-primary">Access Restricted</h3>
              <p className="text-xs ink-secondary max-w-md mx-auto leading-relaxed">
                The active staff identity (<strong>{currentStaff.name}</strong> · <span className="ink-success">{currentStaff.role}</span>) does not possess authority to inspect or modify the <strong>{activeTab}</strong> workspace.
              </p>
              <button
                type="button"
                onClick={() => {
                  const allowed = ROLE_TAB_PERMISSIONS[currentStaff.role];
                  setActiveTab((allowed && (allowed[0] as typeof activeTab)) || "COMMAND_CENTER");
                }}
                className="btn-raised btn-raised-sand rounded-full px-5 py-2 text-xs font-semibold"
              >
                Return to Permitted Workspace
              </button>
            </div>
          ) : (
            <>
        {/* WORKSPACE SUB-NAVIGATION HEADER */}
        {activeTab !== "COMMAND_CENTER" && (
          <div className="mb-6 pb-3 border-b border-theme flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2.5 flex-wrap">
              {activeTab === "CONSIGNMENTS" && (
                <>
                  <button
                    type="button"
                    onClick={() => setConsignmentsSubTab("ORDERS")}
                    className={`btn-raised px-3.5 py-1.5 text-xs flex items-center gap-2 ${
                      consignmentsSubTab === "ORDERS" ? "btn-raised-primary" : "btn-raised-neutral"
                    }`}
                  >
                    <span>📦 Consignments Master</span>
                    <span className="px-1.5 py-0.2 rounded text-[10px] font-mono font-bold opacity-85">
                      {orders.length}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConsignmentsSubTab("PRODUCTION")}
                    className={`btn-raised px-3.5 py-1.5 text-xs flex items-center gap-2 ${
                      consignmentsSubTab === "PRODUCTION" ? "btn-raised-camel" : "btn-raised-neutral"
                    }`}
                  >
                    <span>🔨 Workshop Queue &amp; 7-Day Grace</span>
                    {stats.mtoGraceCount > 0 && (
                      <span className="px-1.5 py-0.2 rounded text-[10px] badge-warning font-mono font-bold">
                        {stats.mtoGraceCount}
                      </span>
                    )}
                  </button>
                </>
              )}

              {activeTab === "CATALOGUE_INVENTORY" && (
                <>
                  <button
                    type="button"
                    onClick={() => setCatalogueSubTab("CATALOGUE")}
                    className={`btn-raised px-3.5 py-1.5 text-xs flex items-center gap-2 ${
                      catalogueSubTab === "CATALOGUE" ? "btn-raised-slate" : "btn-raised-neutral"
                    }`}
                  >
                    <span>🏛️ Architectural Catalogue &amp; Editions</span>
                    <span className="px-1.5 py-0.2 rounded text-[10px] font-mono font-bold opacity-85">
                      {catalogue.length}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCatalogueSubTab("INVENTORY")}
                    className={`btn-raised px-3.5 py-1.5 text-xs flex items-center gap-2 ${
                      catalogueSubTab === "INVENTORY" ? "btn-raised-sand" : "btn-raised-neutral"
                    }`}
                  >
                    <span>📐 Physical Stock Ledger &amp; Bays</span>
                    <span className="px-1.5 py-0.2 rounded text-[10px] font-mono font-bold opacity-85">
                      {inventory.length}
                    </span>
                  </button>
                </>
              )}

              {activeTab === "FULFILLMENT" && (
                <>
                  <button
                    type="button"
                    onClick={() => setFulfillmentSubTab("DISPATCH")}
                    className={`btn-raised px-3.5 py-1.5 text-xs flex items-center gap-2 ${
                      fulfillmentSubTab === "DISPATCH" ? "btn-raised-primary" : "btn-raised-neutral"
                    }`}
                  >
                    <span>🚚 Fragile Crating &amp; Carrier AWB</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setFulfillmentSubTab("PINCODES")}
                    className={`btn-raised px-3.5 py-1.5 text-xs flex items-center gap-2 ${
                      fulfillmentSubTab === "PINCODES" ? "btn-raised-sky" : "btn-raised-neutral"
                    }`}
                  >
                    <span>📍 PIN Delivery Zones &amp; Serviceability</span>
                    <span className="px-1.5 py-0.2 rounded text-[10px] font-mono font-bold opacity-85">
                      {stats.serviceablePinsCount}
                    </span>
                  </button>
                </>
              )}

              {activeTab === "CLIENT_CONCIERGE" && (
                <>
                  <button
                    type="button"
                    onClick={() => setConciergeSubTab("CUSTOMERS")}
                    className={`btn-raised px-3.5 py-1.5 text-xs flex items-center gap-2 ${
                      conciergeSubTab === "CUSTOMERS" ? "btn-raised-slate" : "btn-raised-neutral"
                    }`}
                  >
                    <span>👥 Patrons 360 &amp; Guest Registry</span>
                    <span className="px-1.5 py-0.2 rounded text-[10px] font-mono font-bold opacity-85">
                      {customers.length}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConciergeSubTab("TICKETS")}
                    className={`btn-raised px-3.5 py-1.5 text-xs flex items-center gap-2 ${
                      conciergeSubTab === "TICKETS" ? "btn-raised-primary" : "btn-raised-neutral"
                    }`}
                  >
                    <span>💬 Support &amp; Care Tickets</span>
                    {stats.openTicketsCount > 0 && (
                      <span className="px-1.5 py-0.2 rounded text-[10px] badge-danger font-mono font-bold">
                        {stats.openTicketsCount}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConciergeSubTab("PROPOSALS")}
                    className={`btn-raised px-3.5 py-1.5 text-xs flex items-center gap-2 ${
                      conciergeSubTab === "PROPOSALS" ? "btn-raised-camel" : "btn-raised-neutral"
                    }`}
                  >
                    <span>📜 Bespoke RFQs &amp; 30-Day Quotes</span>
                    <span className="px-1.5 py-0.2 rounded text-[10px] font-mono font-bold opacity-85">
                      {inquiries.length + proposals.length}
                    </span>
                  </button>
                </>
              )}

              {activeTab === "STUDIO_GOVERNANCE" && (
                <>
                  <button
                    type="button"
                    onClick={() => setGovernanceSubTab("SETTINGS")}
                    className={`btn-raised px-3.5 py-1.5 text-xs flex items-center gap-2 ${
                      governanceSubTab === "SETTINGS" ? "btn-raised-primary" : "btn-raised-neutral"
                    }`}
                  >
                    <span>🏛️ Studio Entity &amp; Infrastructure</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setGovernanceSubTab("TEAM")}
                    className={`btn-raised px-3.5 py-1.5 text-xs flex items-center gap-2 ${
                      governanceSubTab === "TEAM" ? "btn-raised-slate" : "btn-raised-neutral"
                    }`}
                  >
                    <span>👥 Team &amp; RBAC</span>
                    <span className="px-1.5 py-0.2 rounded text-[10px] font-mono font-bold opacity-85">
                      {staffDirectory.length}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setGovernanceSubTab("AUDIT")}
                    className={`btn-raised px-3.5 py-1.5 text-xs flex items-center gap-2 ${
                      governanceSubTab === "AUDIT" ? "btn-raised-camel" : "btn-raised-neutral"
                    }`}
                  >
                    <span>📜 Immutable Audit Registry</span>
                    <span className="px-1.5 py-0.2 rounded text-[10px] font-mono font-bold opacity-85">
                      {auditLogs.length}
                    </span>
                  </button>
                </>
              )}
            </div>

            <span className="text-[11px] ink-secondary font-mono hidden sm:inline">
              Workspace · {activeTab}
            </span>
          </div>
        )}

        {/* WORKSPACE 1: COMMAND CENTER */}
        {activeTab === "COMMAND_CENTER" && (() => {
          // Compute domain tabs available to current role
          const domainTabs = [
            { id: "ALL" as const, label: "All Domains", icon: "🌐", count: undefined, visible: true },
            { id: "URGENT" as const, label: "Attention Required", icon: "🚨", count: allUrgentCases.length, highlight: true, visible: true },
            { id: "COMMERCIAL" as const, label: "Commercial & Sales", icon: "💼", count: orders.length, visible: canViewFinancials },
            { id: "WORKSHOP" as const, label: "Workshop & Fulfilment", icon: "🔨", count: stats.mtoGraceCount, visible: canViewWorkshop },
            { id: "OPERATIONS" as const, label: "Client Care & Support", icon: "⚙️", count: stats.openTicketsCount, visible: canViewTickets },
            { id: "AUDIT" as const, label: "Audit Trail", icon: "📜", count: auditLogs.length, visible: canViewAudit },
          ].filter((t) => t.visible);

          // Total committed cash flow for percentage calculations
          const totalCashFlow = Math.max(
            1,
            commercialFinancials.settledRevenue +
              commercialFinancials.advanceCollected +
              commercialFinancials.balancePending +
              commercialFinancials.refundIssuedTotal
          );
          const settledPct = Math.round((commercialFinancials.settledRevenue / totalCashFlow) * 100);
          const advPct = Math.round((commercialFinancials.advanceCollected / totalCashFlow) * 100);
          const balPct = Math.round((commercialFinancials.balancePending / totalCashFlow) * 100);
          const refPct = Math.max(0, 100 - (settledPct + advPct + balPct));

          // Pipeline stage counts for velocity chart (strictly active production gates)
          const pipelineStages = [
            { label: "Grace Hold", count: stats.mtoGraceCount, color: palette.camel },
            { label: "Crafting", count: stats.inProductionCount, color: palette.slate },
            { label: "QC Done", count: orders.filter((o) => o.status === "PRODUCTION_COMPLETED").length, color: palette.emerald },
            { label: "Ready AWB", count: orders.filter((o) => o.status === "AWAITING_DISPATCH").length, color: palette.sky },
            { label: "In Transit", count: orders.filter((o) => o.status === "DISPATCHED").length, color: palette.midnight },
            { label: "Delivered", count: orders.filter((o) => o.status === "DELIVERED").length, color: palette.sand },
          ];
          const maxStageCount = Math.max(1, ...pipelineStages.map((s) => s.count));

          return (
            <div className="space-y-8">
              {/* Header & Controls */}
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-2 border-b border-theme">
                <div>
                  <span className="text-[10px] uppercase font-bold ink-accent tracking-widest block">
                    Studio Operations Cockpit
                  </span>
                  <h2 className="text-xl font-bold ink-primary tracking-tight">Studio Overview</h2>
                  <p className="text-xs ink-secondary">
                    Cross-functional telemetry, live operational exceptions, and role-authorized executive metrics.
                  </p>
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  {canCreateQuote && (
                    <button
                      type="button"
                      onClick={() => setIsProposalModalOpen(true)}
                      className="btn-raised btn-raised-sand text-xs px-3.5 py-1.5 flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <span>+</span>
                      <span>New Custom Quote</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleManualSync}
                    title="Click to sync immediately (auto-syncs every 60s, resets timer)"
                    className="btn-raised btn-raised-primary text-xs px-3.5 py-1.5 flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <span>↻</span>
                    <span>Sync Telemetry</span>
                    <span className="font-mono text-[10px] px-1.5 py-0.2 rounded badge-neutral">
                      {syncCountdown}s
                    </span>
                  </button>
                </div>
              </div>

              {/* Domain Filter Bar (Role-Filtered, Calm Raised Accents) */}
              <div className="flex flex-wrap items-center gap-2 p-2 rounded-2xl surface-card">
                {domainTabs.map((tab) => {
                  const isActive = overviewDomainFilter === tab.id;
                  const variantClass =
                    tab.id === "URGENT"
                      ? "btn-raised-camel"
                      : tab.id === "COMMERCIAL"
                      ? "btn-raised-sand"
                      : tab.id === "WORKSHOP"
                      ? "btn-raised-camel"
                      : tab.id === "OPERATIONS"
                      ? "btn-raised-slate"
                      : "btn-raised-primary";

                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        setOverviewDomainFilter(tab.id);
                        if (tab.id !== "URGENT") setUrgentCategoryFilter("ALL");
                      }}
                      className={`btn-raised px-3.5 py-2 text-xs flex items-center gap-2 ${
                        isActive ? variantClass : "btn-raised-neutral"
                      }`}
                    >
                      <span>{tab.icon}</span>
                      <span>{tab.label}</span>
                      {tab.count !== undefined && (
                        <span
                          className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold font-mono ${
                            tab.highlight && tab.count > 0 ? "badge-danger" : "badge-neutral"
                          }`}
                        >
                          {tab.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Top 4 Interactive Pulse Cards (Role Authority Honored) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {/* Card 1: Role Authority */}
                {canViewFinancials ? (
                  <div
                    onClick={() => setOverviewDomainFilter("COMMERCIAL")}
                    className="p-5 rounded-2xl surface-card border border-theme hover:border-theme surface-row-hover transition-all cursor-pointer group space-y-2 select-none shadow-sm"
                  >
                    <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider ink-secondary">
                      <span>Net Verified Revenue</span>
                      <span className="ink-accent opacity-0 group-hover:opacity-100 transition-opacity">Financial Flow →</span>
                    </div>
                    <p className="text-2xl font-bold ink-primary group-hover:opacity-90 transition-colors">
                      {formatPrice(stats.netRevenue)}
                    </p>
                    <p className="text-[11px] ink-success">
                      Gross: {formatPrice(stats.grossRevenue)} · Refunds: {formatPrice(stats.totalRefunded)}
                    </p>
                  </div>
                ) : canViewWorkshop ? (
                  <div
                    onClick={() => navigateTo("CONSIGNMENTS", "PRODUCTION")}
                    className="p-5 rounded-2xl surface-card border border-theme hover:border-theme surface-row-hover transition-all cursor-pointer group space-y-2 select-none shadow-sm"
                  >
                    <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider ink-secondary">
                      <span>Workshop Active Units</span>
                      <span className="ink-accent opacity-0 group-hover:opacity-100 transition-opacity">Workshop Queue →</span>
                    </div>
                    <p className="text-2xl font-bold ink-primary group-hover:opacity-90 transition-colors">
                      {stats.inProductionCount} in Machining/QC
                    </p>
                    <p className="text-[11px] ink-warning">
                      {stats.activeGraceHoldsCount} active 7-day grace holds
                      {stats.mtoGraceCount > stats.activeGraceHoldsCount
                        ? ` · ${stats.mtoGraceCount - stats.activeGraceHoldsCount} Day 8 unlocked`
                        : ""}
                    </p>
                  </div>
                ) : (
                  <div
                    onClick={() => navigateTo("CLIENT_CONCIERGE", "TICKETS")}
                    className="p-5 rounded-2xl surface-card border border-theme hover:border-theme surface-row-hover transition-all cursor-pointer group space-y-2 select-none shadow-sm"
                  >
                    <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider ink-secondary">
                      <span>Open Support Tickets</span>
                      <span className="ink-accent opacity-0 group-hover:opacity-100 transition-opacity">Support Desk →</span>
                    </div>
                    <p className="text-2xl font-bold ink-primary group-hover:opacity-90 transition-colors">
                      {stats.openTicketsCount} Active Requests
                    </p>
                    <p className="text-[11px] ink-danger">
                      {tickets.filter((t) => t.priority === "URGENT").length} urgent escalations
                    </p>
                  </div>
                )}

                {/* Card 2: Active Pipeline (Excluding Cancelled) */}
                <div
                  onClick={() => navigateTo("CONSIGNMENTS", "ORDERS")}
                  className="p-5 rounded-2xl surface-card border border-theme hover:border-theme surface-row-hover transition-all cursor-pointer group space-y-2 select-none shadow-sm"
                >
                  <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider ink-secondary">
                    <span>Active Pipeline</span>
                    <span className="ink-accent opacity-0 group-hover:opacity-100 transition-opacity">View Orders →</span>
                  </div>
                  <p className="text-2xl font-bold ink-primary group-hover:opacity-90 transition-colors">
                    {stats.activeOrdersCount} Active Consignments
                  </p>
                  <p className="text-[11px] ink-secondary">
                    {orders.filter((o) => o.mode === "READY_STOCK" && o.status !== "CANCELLED" && o.status !== "REFUNDED").length} Ready Stock · {orders.filter((o) => o.mode === "MADE_TO_ORDER" && o.status !== "CANCELLED" && o.status !== "REFUNDED").length} Made to Order ({stats.cancelledOrdersCount} cancelled excluded)
                  </p>
                </div>

                {/* Card 3: Role Authority */}
                {canViewWorkshop ? (
                  <div
                    onClick={() => navigateTo("CONSIGNMENTS", "PRODUCTION")}
                    className="p-5 rounded-2xl surface-card border border-theme hover:border-theme surface-row-hover transition-all cursor-pointer group space-y-2 select-none shadow-sm"
                  >
                    <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider ink-secondary">
                      <span>Workshop Grace Holds</span>
                      <span className="ink-accent opacity-0 group-hover:opacity-100 transition-opacity">Grace Queue →</span>
                    </div>
                    <p className="text-2xl font-bold ink-warning transition-colors">
                      {stats.activeGraceHoldsCount} Active Holds
                    </p>
                    <p className="text-[11px] ink-secondary">
                      {stats.minGraceDays !== null
                        ? `Earliest: ${stats.minGraceDays === 0 ? "Release Ready Today" : `${stats.minGraceDays}d remaining`} · Day 8 Machining`
                        : stats.mtoGraceCount > 0
                        ? `${stats.mtoGraceCount} Day 8 unlocked · Ready for workshop`
                        : "None in grace · All Day 8 unlocked"}
                    </p>
                  </div>
                ) : canViewProposals ? (
                  <div
                    onClick={() => navigateTo("CLIENT_CONCIERGE", "PROPOSALS")}
                    className="p-5 rounded-2xl surface-card border border-theme hover:border-theme surface-row-hover transition-all cursor-pointer group space-y-2 select-none shadow-sm"
                  >
                    <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider ink-secondary">
                      <span>Bespoke Quotes & RFQs</span>
                      <span className="ink-accent opacity-0 group-hover:opacity-100 transition-opacity">Quotes Console →</span>
                    </div>
                    <p className="text-2xl font-bold ink-accent group-hover:opacity-90 transition-colors">
                      {inquiries.length + proposals.length} Active
                    </p>
                    <p className="text-[11px] ink-secondary">
                      {inquiries.filter((i) => i.status === "NEW").length} New Inquiries · {proposals.filter((p) => p.status === "DRAFT").length} Drafts
                    </p>
                  </div>
                ) : (
                  <div
                    onClick={() => navigateTo("CLIENT_CONCIERGE", "TICKETS")}
                    className="p-5 rounded-2xl surface-card border border-theme hover:border-theme surface-row-hover transition-all cursor-pointer group space-y-2 select-none shadow-sm"
                  >
                    <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider ink-secondary">
                      <span>Resolved Client Requests</span>
                      <span className="ink-accent opacity-0 group-hover:opacity-100 transition-opacity">Ticket Archive →</span>
                    </div>
                    <p className="text-2xl font-bold ink-success transition-colors">
                      {tickets.filter((t) => t.status === "RESOLVED").length} Resolved
                    </p>
                    <p className="text-[11px] ink-secondary">
                      Assistance successfully delivered
                    </p>
                  </div>
                )}

                {/* Card 4: Urgent Bottlenecks */}
                <div
                  onClick={() => setOverviewDomainFilter("URGENT")}
                  className={`p-5 rounded-2xl border transition-all cursor-pointer group space-y-2 select-none shadow-sm ${
                    allUrgentCases.length > 0
                      ? "badge-danger border-theme-strong shadow-xs"
                      : "surface-card border-theme hover:border-theme-strong"
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider">
                    <span className="flex items-center gap-1.5 ink-danger font-bold">
                      <span className="h-2 w-2 rounded-full bg-rose-600 animate-pulse" />
                      Urgent Bottlenecks
                    </span>
                    <span className="ink-danger opacity-0 group-hover:opacity-100 transition-opacity font-semibold">Triage →</span>
                  </div>
                  <p className="text-2xl font-bold ink-danger transition-colors">
                    {allUrgentCases.length} Action-Required
                  </p>
                  <p className="text-[11px] ink-danger opacity-85 font-medium">
                    {allUrgentCases.length === 0 ? "All authorized queues operating smoothly" : "Filtered to your staff authority"}
                  </p>
                </div>
              </div>

              {/* ATTENTION REQUIRED SHELF (The Exception-Based Cockpit with Categorical Grouping & Dividers) */}
              {(overviewDomainFilter === "URGENT" || (overviewDomainFilter === "ALL" && allUrgentCases.length > 0)) && (
                <div className="p-6 rounded-2xl surface-card border border-amber-900/40 shadow-md space-y-5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-theme pb-3">
                    <div className="flex items-center gap-2.5">
                      <span className="text-lg">🚨</span>
                      <div>
                        <h3 className="font-bold text-sm ink-primary">Attention Required · Urgent Exceptions</h3>
                        <p className="text-[11px] ink-secondary">
                          Actionable operational items requiring staff decisions (filtered by your role: <span className="ink-accent">{currentStaff.role}</span>).
                        </p>
                      </div>
                    </div>

                    {/* Sub-filters for urgent items */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setUrgentCategoryFilter("ALL")}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                          urgentCategoryFilter === "ALL"
                            ? "btn-raised-primary shadow-xs"
                            : "surface-sub ink-secondary hover:opacity-90"
                        }`}
                      >
                        All ({allUrgentCases.length})
                      </button>
                      {URGENT_CATEGORIES_CONFIG.map((sub) => {
                        const count = allUrgentCases.filter((c) => c.category === sub.id).length;
                        if (count === 0) return null;
                        return (
                          <button
                            key={sub.id}
                            type="button"
                            onClick={() => setUrgentCategoryFilter(sub.id)}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors flex items-center gap-1 ${
                              urgentCategoryFilter === sub.id
                                ? "btn-raised-primary shadow-xs"
                                : "surface-sub ink-secondary hover:opacity-90"
                            }`}
                          >
                            <span>{sub.icon}</span>
                            <span>{sub.label}</span>
                            <span className="opacity-80 text-[10px]">({count})</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {filteredUrgentCases.length === 0 ? (
                    <div className="py-8 text-center text-xs ink-secondary space-y-2">
                      <span className="text-2xl block ink-success">✓</span>
                      <p className="font-medium ink-primary">No pending items in this category.</p>
                      <p className="text-[11px]">All queues within your authority are currently on schedule.</p>
                    </div>
                  ) : (
                    <div className="space-y-6">
                      {groupedUrgentCases.map((group, groupIdx) => (
                        <div key={group.id} className="space-y-3">
                          {/* Divider line when next type of card starts */}
                          {groupIdx > 0 && (
                            <div className="border-t border-theme pt-4 mt-2" />
                          )}

                          {/* Category Group Header */}
                          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-1 pb-1">
                            <div className="flex items-center gap-2">
                              <span className="text-sm">{group.icon}</span>
                              <h4 className="text-xs font-bold ink-primary uppercase tracking-wider">
                                {group.title}
                              </h4>
                              <span className="px-1.5 py-0.2 rounded text-[10px] font-bold surface-sub ink-accent border border-theme">
                                {group.items.length} {group.items.length === 1 ? "case" : "cases"}
                              </span>
                            </div>
                            {group.subtitle && (
                              <p className="text-[11px] ink-secondary">
                                {group.subtitle}
                              </p>
                            )}
                          </div>

                          {/* Grid of cards in this category */}
                          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
                            {group.items.map((item) => (
                              <div
                                key={item.id}
                                className={`p-4 rounded-xl surface-sub border flex flex-col justify-between space-y-3 transition-all  ${
                                  item.badgeColor === "rose"
                                    ? "border-l-4 border-l-rose-500 border-y border-r border-theme"
                                    : item.badgeColor === "amber"
                                    ? "border-l-4 border-l-amber-500 border-y border-r border-theme"
                                    : item.badgeColor === "emerald"
                                    ? "border-l-4 border-l-emerald-500 border-y border-r border-theme"
                                    : "border-l-4 border-l-amber-600/70 border-y border-r border-theme"
                                }`}
                              >
                                <div className="space-y-1.5">
                                  <div className="flex items-center justify-between">
                                    <span className="text-[10px] uppercase font-bold tracking-wider ink-secondary">
                                      {item.categoryLabel}
                                    </span>
                                    <span
                                      className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                        item.badgeColor === "rose"
                                          ? "badge-danger"
                                          : item.badgeColor === "amber"
                                          ? "badge-warning"
                                          : item.badgeColor === "emerald"
                                          ? "badge-success"
                                          : "surface-sub ink-accent border border-theme"
                                      }`}
                                    >
                                      {item.badge}
                                    </span>
                                  </div>
                                  <h4 className="text-xs font-bold ink-primary line-clamp-1">{item.title}</h4>
                                  <p className="text-[11px] ink-secondary line-clamp-2 leading-relaxed">
                                    {item.description}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={item.onAction}
                                  className="btn-raised btn-raised-neutral w-full py-2 px-3 rounded-lg hover:opacity-90 border text-xs font-semibold text-center transition-colors flex items-center justify-center gap-1"
                                >
                                  <span>{item.actionLabel}</span>
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* DOMAIN 1: COMMERCIAL & SALES STREAM (With Financial Segregation & Charts) */}
              {canViewFinancials && (overviewDomainFilter === "ALL" || overviewDomainFilter === "COMMERCIAL") && (
                <div className="space-y-5">
                  <div className="flex items-center justify-between border-b border-theme pb-2">
                    <div className="flex items-center gap-2">
                      <span className="text-base">💼</span>
                      <h3 className="font-bold text-sm ink-primary">Commercial & Sales Telemetry</h3>
                      <span className="text-xs ink-secondary">
                        ({orders.length} Consignments · {inquiries.length + proposals.length} Quotes)
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      {canViewProposals && (
                        <button
                          type="button"
                          onClick={() => navigateTo("CLIENT_CONCIERGE", "PROPOSALS")}
                          className="text-xs font-semibold ink-secondary hover:opacity-90 transition-colors"
                        >
                          Inquiries & Quotes ({inquiries.length + proposals.length}) →
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => navigateTo("CONSIGNMENTS", "ORDERS")}
                        className="text-xs font-semibold ink-accent hover:underline"
                      >
                        View All Orders ({orders.length}) →
                      </button>
                    </div>
                  </div>

                  {/* Financial Overview Segregation: 4 Distinct Status Cards */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    {/* 1. Paid 100% */}
                    <div
                      onClick={() => setCommercialLedgerFilter("SETTLED")}
                      className={`p-4 rounded-xl border transition-all cursor-pointer space-y-1.5 shadow-sm ${
                        commercialLedgerFilter === "SETTLED"
                          ? "surface-card border-emerald-500/80 ring-1 ring-emerald-500/50"
                          : "surface-card border-theme hover:border-theme"
                      }`}
                    >
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold uppercase tracking-wider ink-secondary">Paid 100% (Settled)</span>
                        <span className="px-1.5 py-0.2 rounded text-[10px] font-bold badge-success">
                          {commercialFinancials.settledOrders.length}
                        </span>
                      </div>
                      <p className="text-xl font-bold ink-success">
                        {formatPrice(commercialFinancials.settledRevenue)}
                      </p>
                      <p className="text-[10px] ink-secondary">Fully cleared ready stock & delivered</p>
                    </div>

                    {/* 2. Paid 25% Advance */}
                    <div
                      onClick={() => setCommercialLedgerFilter("STAGED")}
                      className={`p-4 rounded-xl border transition-all cursor-pointer space-y-1.5 shadow-sm ${
                        commercialLedgerFilter === "STAGED"
                          ? "surface-card border-theme-strong ring-1 ring-1 ring-current/25"
                          : "surface-card border-theme hover:border-theme"
                      }`}
                    >
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold uppercase tracking-wider ink-secondary">Paid 25% Advance</span>
                        <span className="px-1.5 py-0.2 rounded text-[10px] font-bold surface-sub ink-accent border border-theme">
                          {commercialFinancials.stagedOrders.length}
                        </span>
                      </div>
                      <p className="text-xl font-bold ink-accent">
                        {formatPrice(commercialFinancials.advanceCollected)}
                      </p>
                      <p className="text-[10px] ink-secondary">Committed MTO production deposits</p>
                    </div>

                    {/* 3. 75% Final Balance Pending */}
                    <div
                      onClick={() => setCommercialLedgerFilter("STAGED")}
                      className={`p-4 rounded-xl border transition-all cursor-pointer space-y-1.5 shadow-sm ${
                        commercialLedgerFilter === "STAGED"
                          ? "surface-card border-amber-500/80 ring-1 ring-amber-500/50"
                          : "surface-card border-theme hover:border-theme"
                      }`}
                    >
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold uppercase tracking-wider ink-secondary">75% Balance Pending</span>
                        <span className="px-1.5 py-0.2 rounded text-[10px] font-bold badge-warning">
                          Due Pre-AWB
                        </span>
                      </div>
                      <p className="text-xl font-bold ink-warning">
                        {formatPrice(commercialFinancials.balancePending)}
                      </p>
                      <p className="text-[10px] ink-secondary">Payable upon QC before consignment release</p>
                    </div>

                    {/* 4. Cancelled & Refunds */}
                    <div
                      onClick={() =>
                        setCommercialLedgerFilter(
                          commercialFinancials.refundPendingOrders.length > 0 ? "REFUND_PENDING" : "REFUND_ISSUED"
                        )
                      }
                      className={`p-4 rounded-xl border transition-all cursor-pointer space-y-1.5 shadow-sm ${
                        commercialLedgerFilter === "REFUND_PENDING" || commercialLedgerFilter === "REFUND_ISSUED"
                          ? "surface-card border-rose-500/80 ring-1 ring-rose-500/50"
                          : "surface-card border-theme hover:border-theme"
                      }`}
                    >
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold uppercase tracking-wider ink-secondary">Cancelled & Refunds</span>
                        <span
                          className={`px-1.5 py-0.2 rounded text-[10px] font-bold ${
                            commercialFinancials.refundPendingOrders.length > 0
                              ? "badge-danger"
                              : "surface-sub ink-secondary border border-theme"
                          }`}
                        >
                          {commercialFinancials.refundPendingOrders.length > 0 ? "Pending Action" : "Settled"}
                        </span>
                      </div>
                      <div className="text-xs space-y-0.5">
                        <div className="flex justify-between">
                          <span className="ink-secondary">Pending:</span>
                          <span className="font-bold ink-danger">
                            {formatPrice(commercialFinancials.refundPendingTotal)} ({commercialFinancials.refundPendingOrders.length})
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="ink-secondary">Settled:</span>
                          <span className="font-semibold ink-success">
                            {formatPrice(commercialFinancials.refundIssuedTotal)} ({commercialFinancials.refundIssuedOrders.length})
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Visual Financial Charts (SVG) */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                    {/* Chart 1: Financial Settlement Distribution */}
                    <div className="lg:col-span-6 p-5 rounded-2xl surface-card border border-theme space-y-4 shadow-sm">
                      <div className="flex items-center justify-between border-b border-theme pb-3">
                        <div>
                          <h4 className="font-semibold text-xs ink-primary uppercase tracking-wider">
                            Financial Settlement Flow
                          </h4>
                          <p className="text-[11px] ink-secondary">
                            Distribution of total committed ledger volume ({formatPrice(totalCashFlow)})
                          </p>
                        </div>
                        <span className="text-[10px] font-mono ink-accent font-bold">LEDGER-VERIFIED</span>
                      </div>

                      {/* Multi-segmented Visual Stacked Bar */}
                      <div className="space-y-2 pt-1">
                        <div className="h-4 w-full surface-inset rounded-full overflow-hidden flex border border-theme">
                          {settledPct > 0 && (
                            <div
                              style={{ width: `${settledPct}%` }}
                              title={`100% Settled: ${formatPrice(commercialFinancials.settledRevenue)} (${settledPct}%)`}
                              className="h-full bg-emerald-500 hover:opacity-90 transition-all cursor-pointer"
                            />
                          )}
                          {advPct > 0 && (
                            <div
                              style={{ width: `${advPct}%` }}
                              title={`25% Advance: ${formatPrice(commercialFinancials.advanceCollected)} (${advPct}%)`}
                              className="h-full badge-warm hover:opacity-90 transition-all cursor-pointer"
                            />
                          )}
                          {balPct > 0 && (
                            <div
                              style={{ width: `${balPct}%` }}
                              title={`75% Due: ${formatPrice(commercialFinancials.balancePending)} (${balPct}%)`}
                              className="h-full bg-amber-400 hover:opacity-90 transition-all cursor-pointer"
                            />
                          )}
                          {refPct > 0 && (
                            <div
                              style={{ width: `${refPct}%` }}
                              title={`Refunds: ${formatPrice(commercialFinancials.refundIssuedTotal)} (${refPct}%)`}
                              className="h-full bg-rose-400 hover:opacity-90 transition-all cursor-pointer"
                            />
                          )}
                        </div>

                        {/* Legend */}
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 text-[11px]">
                          <div className="flex items-center gap-1.5">
                            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 shrink-0" />
                            <div className="min-w-0">
                              <span className="ink-secondary block truncate">100% Settled</span>
                              <strong className="ink-primary font-mono text-[10px]">{settledPct}%</strong>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <span className="h-2.5 w-2.5 rounded-full badge-warm shrink-0" />
                            <div className="min-w-0">
                              <span className="ink-secondary block truncate">25% Advance</span>
                              <strong className="ink-primary font-mono text-[10px]">{advPct}%</strong>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <span className="h-2.5 w-2.5 rounded-full bg-amber-400 shrink-0" />
                            <div className="min-w-0">
                              <span className="ink-secondary block truncate">75% Pending</span>
                              <strong className="ink-primary font-mono text-[10px]">{balPct}%</strong>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <span className="h-2.5 w-2.5 rounded-full bg-rose-400 shrink-0" />
                            <div className="min-w-0">
                              <span className="ink-secondary block truncate">Refunds</span>
                              <strong className="ink-primary font-mono text-[10px]">{refPct}%</strong>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Chart 2: Order Pipeline Velocity by Stage (Fixed Visible X-Axis Labels) */}
                    <div className="lg:col-span-6 p-5 rounded-2xl surface-card border border-theme space-y-4 shadow-sm flex flex-col justify-between">
                      <div className="flex items-center justify-between border-b border-theme pb-3">
                        <div>
                          <h4 className="font-semibold text-xs ink-primary uppercase tracking-wider">
                            Order Pipeline Milestone Velocity
                          </h4>
                          <p className="text-[11px] ink-secondary">
                            Active consignments across 6 production gates ({stats.activeOrdersCount} live · {stats.cancelledOrdersCount} cancelled excluded)
                          </p>
                        </div>
                        <span className="text-[10px] font-mono ink-success font-bold">LIVE TELEMETRY</span>
                      </div>

                      {/* Bar Columns & Dedicated Visible X-Axis Labels */}
                      <div className="pt-2">
                        {/* Upper Section: Bar Columns and Numeric Heights */}
                        <div className="h-28 w-full flex items-end justify-between gap-2 px-1">
                          {pipelineStages.map((stage) => {
                            const heightPct = Math.max(12, Math.round((stage.count / maxStageCount) * 100));
                            return (
                              <div
                                key={stage.label}
                                className="flex-1 flex flex-col items-center justify-end h-full group cursor-default"
                              >
                                <span className="text-[11px] font-mono font-bold ink-primary group-hover:opacity-90 transition-colors mb-1.5">
                                  {stage.count}
                                </span>
                                <div className="w-full max-w-[32px] h-20 surface-inset rounded-t-md overflow-hidden flex items-end border border-theme p-0.5">
                                  <div
                                    style={{
                                      height: `${heightPct}%`,
                                      backgroundColor: stage.color,
                                    }}
                                    className="w-full rounded-t-sm transition-all duration-500 hover:brightness-110"
                                    title={`${stage.label}: ${stage.count} active consignments`}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {/* Baseline Axis Rule */}
                        <div className="w-full border-b border-theme mt-1" />

                        {/* Lower Section: X-Axis Labels (Dedicated Row, Guaranteed Visible) */}
                        <div className="flex items-start justify-between gap-2 px-1 pt-2">
                          {pipelineStages.map((stage) => (
                            <div
                              key={stage.label}
                              className="flex-1 flex flex-col items-center text-center group cursor-default"
                            >
                              <span className="text-[10px] font-semibold ink-secondary group-hover:opacity-90 transition-colors leading-tight whitespace-normal break-words">
                                {stage.label}
                              </span>
                              <span
                                className="h-1 w-3 rounded-full mt-1 opacity-70 group-hover:opacity-100 transition-opacity"
                                style={{ backgroundColor: stage.color }}
                              />
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Consignments Table & Inquiries (With Ledger Filters) */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                    {/* Left: Consignments Mini-Table */}
                    <div className="lg:col-span-8 p-5 rounded-2xl surface-card border border-theme space-y-4 shadow-sm">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-theme pb-3">
                        <div>
                          <h4 className="font-semibold text-xs ink-primary uppercase tracking-wider">
                            Consignments by Financial Status
                          </h4>
                          <p className="text-[11px] ink-secondary">Showing {filteredCommercialOrders.length} matching orders</p>
                        </div>

                        {/* Financial Ledger Filter Switcher */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          {[
                            { id: "ALL" as const, label: `All (${orders.length})` },
                            { id: "SETTLED" as const, label: `100% Settled (${commercialFinancials.settledOrders.length})` },
                            { id: "STAGED" as const, label: `25% Adv / 75% Due (${commercialFinancials.stagedOrders.length})` },
                            { id: "REFUND_PENDING" as const, label: `Refund Pending (${commercialFinancials.refundPendingOrders.length})` },
                            { id: "REFUND_ISSUED" as const, label: `Refund Issued (${commercialFinancials.refundIssuedOrders.length})` },
                          ].map((btn) => (
                            <button
                              key={btn.id}
                              type="button"
                              onClick={() => setCommercialLedgerFilter(btn.id)}
                              className={`px-2 py-0.5 rounded text-[10px] font-semibold transition-colors ${
                                commercialLedgerFilter === btn.id
                                  ? "btn-raised-primary shadow-xs"
                                  : "surface-sub ink-secondary hover:opacity-90"
                              }`}
                            >
                              {btn.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="divide-y divide-theme">
                        {filteredCommercialOrders.slice(0, 5).map((order) => (
                          <div
                            key={order.id}
                            onClick={() => setSelectedOrder(order)}
                            className="py-3 px-2 -mx-2 rounded-lg surface-row-hover transition-colors cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                          >
                            <div className="space-y-1">
                              <div className="flex items-center gap-2">
                                <span className="font-mono font-bold ink-primary">{order.orderNumber}</span>
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                                    order.mode === "READY_STOCK"
                                      ? "surface-sub ink-accent border border-theme"
                                      : "badge-warning"
                                  }`}
                                >
                                  {order.mode === "READY_STOCK" ? "Ready Stock" : "Made to Order"}
                                </span>
                                <span className="px-1.5 py-0.5 rounded text-[10px] font-medium surface-sub ink-secondary">
                                  {order.status.replace(/_/g, " ")}
                                </span>
                              </div>
                              <p className="ink-secondary">
                                {order.customerName} · {order.city}, {order.state} ({order.pincode})
                              </p>
                            </div>
                            <div className="flex items-center gap-4 sm:self-center">
                              <div className="text-right space-y-0.5">
                                <span className="font-semibold ink-primary block">
                                  {formatPrice(order.totalAmountRupees)}
                                </span>
                                {order.status === "CANCELLED" || order.status === "REFUNDED" ? (
                                  <p className="text-[10px] ink-danger font-semibold">
                                    Refund: {formatPrice(order.refund?.amountRupees ?? order.amountPaidRupees)}
                                  </p>
                                ) : (
                                  <>
                                    <p className="text-[10px] ink-success">Paid: {formatPrice(order.amountPaidRupees)}</p>
                                    {order.balanceDueRupees > 0 && (
                                      <p className="text-[10px] ink-warning">Due: {formatPrice(order.balanceDueRupees)}</p>
                                    )}
                                  </>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedOrder(order);
                                }}
                                className="px-2.5 py-1 rounded surface-sub surface-row-hover ink-accent border border-theme text-[11px] font-semibold transition-colors"
                              >
                                Inspect →
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Right: Bespoke Quotes & Inquiries Snapshot */}
                    <div className="lg:col-span-4 p-5 rounded-2xl surface-card border border-theme space-y-4 shadow-sm flex flex-col justify-between">
                      <div className="space-y-3">
                        <div className="flex items-center justify-between border-b border-theme pb-3">
                          <h4 className="font-semibold text-xs ink-primary uppercase tracking-wider">
                            Bespoke Quotes & RFQs
                          </h4>
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded surface-sub ink-accent">
                            {inquiries.length + proposals.length} Active
                          </span>
                        </div>

                        <div className="space-y-2.5">
                          {inquiries.slice(0, 3).map((inq) => (
                            <div
                              key={inq.id}
                              className="p-3 rounded-xl surface-sub border border-theme text-xs space-y-1.5"
                            >
                              <div className="flex justify-between items-center text-[11px]">
                                <strong className="ink-primary truncate">{inq.clientName}</strong>
                                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold surface-sub ink-accent border border-theme">
                                  {inq.status}
                                </span>
                              </div>
                              <p className="text-[11px] ink-secondary line-clamp-1">
                                {inq.requestedEditions || `${inq.quantityUnits} unit(s)`} · {inq.destinationCity}
                              </p>
                            </div>
                          ))}

                          {proposals.slice(0, 2).map((prop) => (
                            <div
                              key={prop.id}
                              className="p-3 rounded-xl surface-sub border border-theme text-xs space-y-1.5"
                            >
                              <div className="flex justify-between items-center text-[11px]">
                                <strong className="ink-primary truncate font-mono">{prop.quoteNumber}</strong>
                                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold badge-warning">
                                  {prop.status}
                                </span>
                              </div>
                              <p className="text-[11px] ink-secondary line-clamp-1">
                                {prop.customerName} · {prop.versions?.[prop.versions.length - 1]?.quotedAmount ? formatPrice(prop.versions[prop.versions.length - 1].quotedAmount) : "Pending"}
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>

                      {canViewProposals && (
                        <button
                          type="button"
                          onClick={() => navigateTo("CLIENT_CONCIERGE", "PROPOSALS")}
                          className="w-full mt-3 py-2 px-3 rounded-xl surface-sub surface-row-hover ink-accent border border-theme text-xs font-semibold transition-colors text-center"
                        >
                          Open Inquiries & Quotes Console →
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* DOMAIN 2: WORKSHOP & FULFILMENT STREAM */}
              {canViewWorkshop && (overviewDomainFilter === "ALL" || overviewDomainFilter === "WORKSHOP") && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between border-b border-theme pb-2">
                    <div className="flex items-center gap-2">
                      <span className="text-base">🔨</span>
                      <h3 className="font-bold text-sm ink-primary">Workshop & Fulfilment Pipeline</h3>
                      <span className="text-xs ink-secondary">({stats.mtoGraceCount} MTO Grace Holds · Logistics Telemetry)</span>
                    </div>
                    <div className="flex items-center gap-3">
                      {canViewDispatch && (
                        <button
                          type="button"
                          onClick={() => navigateTo("FULFILLMENT", "DISPATCH")}
                          className="text-xs font-semibold ink-secondary hover:opacity-90 transition-colors"
                        >
                          Logistics & AWB →
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => navigateTo("CONSIGNMENTS", "PRODUCTION")}
                        className="text-xs font-semibold ink-accent hover:underline"
                      >
                        Workshop Grace Queue ({stats.mtoGraceCount}) →
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                    {/* Left: 7-Day Grace Hold Monitor */}
                    <div className="lg:col-span-7 p-5 rounded-2xl surface-card border border-theme space-y-4 shadow-sm">
                      <div className="flex items-center justify-between border-b border-theme pb-3">
                        <div>
                          <h4 className="font-semibold text-xs ink-primary uppercase tracking-wider">
                            7-Day Grace Hold Queue
                          </h4>
                          <p className="text-[11px] ink-secondary">
                            Client alterations allowed during Days 1–7. Machining commences Day 8.
                          </p>
                        </div>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded badge-warning">
                          {stats.activeGraceHoldsCount} Active
                        </span>
                      </div>

                      <div className="space-y-3">
                        {orders.filter((o) => o.mode === "MADE_TO_ORDER" && o.isGraceActive && o.status !== "CANCELLED" && o.status !== "REFUNDED").length === 0 ? (
                          <div className="py-6 text-center text-xs ink-secondary surface-sub rounded-xl border border-theme space-y-1">
                            <p className="font-semibold ink-primary">No active Made-to-Order grace holds.</p>
                            <p className="text-[11px]">All confirmed orders have passed Day 7 and commenced physical machining.</p>
                          </div>
                        ) : (
                          orders
                            .filter((o) => o.mode === "MADE_TO_ORDER" && o.isGraceActive && o.status !== "CANCELLED" && o.status !== "REFUNDED")
                            .slice(0, 4)
                            .map((order) => {
                            const daysRemaining = order.graceDaysRemaining ?? 0;
                            const elapsedDays = Math.max(0, Math.min(7, 7 - daysRemaining));
                            const percent = Math.round((elapsedDays / 7) * 100);
                            return (
                              <div
                                key={order.id}
                                className="p-3.5 rounded-xl surface-sub border border-theme space-y-2.5"
                              >
                                <div className="flex items-center justify-between text-xs">
                                  <div className="flex items-center gap-2">
                                    <span className="font-mono font-bold ink-primary">{order.orderNumber}</span>
                                    <span className="ink-secondary">({order.customerName})</span>
                                  </div>
                                  <span
                                    className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                      daysRemaining === 0
                                        ? "badge-success"
                                        : daysRemaining <= 2
                                        ? "badge-warning"
                                        : "surface-sub ink-accent border border-theme"
                                    }`}
                                  >
                                    {daysRemaining === 0 ? "Release Ready Today" : `Day ${elapsedDays}/7 (${daysRemaining}d Left)`}
                                  </span>
                                </div>

                                <div className="space-y-1">
                                  <div className="h-1.5 w-full surface-sub rounded-full overflow-hidden">
                                    <div
                                      className={`h-full rounded-full transition-all ${
                                        daysRemaining === 0
                                          ? "bg-emerald-500"
                                          : daysRemaining <= 2
                                          ? "bg-amber-400"
                                          : "badge-warm"
                                      }`}
                                      style={{ width: `${percent}%` }}
                                    />
                                  </div>
                                  <div className="flex justify-between text-[10px] ink-muted">
                                    <span>Day 1 (Hold Placed)</span>
                                    <span>Day 7 (Client Lock)</span>
                                    <span>Day 8 (Machining Release)</span>
                                  </div>
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => navigateTo("CONSIGNMENTS", "PRODUCTION")}
                        className="w-full py-2 px-3 rounded-xl surface-sub surface-row-hover ink-accent border border-theme text-xs font-semibold transition-colors text-center"
                      >
                        Manage Workshop Queue & Release Releases →
                      </button>
                    </div>

                    {/* Right: Logistics & Fulfilment Telemetry */}
                    <div className="lg:col-span-5 p-5 rounded-2xl surface-card border border-theme space-y-4 shadow-sm flex flex-col justify-between">
                      <div className="space-y-3">
                        <div className="flex items-center justify-between border-b border-theme pb-3">
                          <h4 className="font-semibold text-xs ink-primary uppercase tracking-wider">
                            Logistics & Dispatch
                          </h4>
                          <span className="text-[11px] ink-secondary">Insured Transport Status</span>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          <div className="p-3 rounded-xl surface-sub border border-theme space-y-1">
                            <span className="text-[10px] ink-secondary block uppercase font-medium">Awaiting Dispatch</span>
                            <span className="text-xl font-bold ink-warning">
                              {orders.filter((o) => o.status === "AWAITING_DISPATCH").length}
                            </span>
                          </div>
                          <div className="p-3 rounded-xl surface-sub border border-theme space-y-1">
                            <span className="text-[10px] ink-secondary block uppercase font-medium">In Transit / AWB</span>
                            <span className="text-xl font-bold text-blue-300">
                              {orders.filter((o) => o.status === "DISPATCHED").length}
                            </span>
                          </div>
                          <div className="p-3 rounded-xl surface-sub border border-theme space-y-1">
                            <span className="text-[10px] ink-secondary block uppercase font-medium">Delivered</span>
                            <span className="text-xl font-bold ink-success">
                              {orders.filter((o) => o.status === "DELIVERED").length}
                            </span>
                          </div>
                          <div className="p-3 rounded-xl surface-sub border border-theme space-y-1">
                            <span className="text-[10px] ink-secondary block uppercase font-medium">Delivery PINs</span>
                            <span className="text-xl font-bold ink-accent">
                              {stats.serviceablePinsCount} Active
                            </span>
                          </div>
                        </div>

                        <div className="pt-2 space-y-2">
                          <span className="text-[11px] font-semibold ink-primary block">Recent Dispatches:</span>
                          {orders
                            .filter((o) => o.awbNumber)
                            .slice(0, 2)
                            .map((o) => (
                              <div key={o.id} className="p-2.5 rounded-lg surface-sub border border-theme text-xs flex justify-between items-center">
                                <div>
                                  <span className="font-mono font-bold ink-primary">{o.orderNumber}</span>
                                  <p className="text-[10px] ink-secondary">{o.carrierName || "Assigned Courier"} · {o.awbNumber}</p>
                                </div>
                                <span className="text-[10px] font-semibold ink-success">AWB Active</span>
                              </div>
                            ))}
                        </div>
                      </div>

                      {canViewDispatch && (
                        <button
                          type="button"
                          onClick={() => navigateTo("FULFILLMENT", "DISPATCH")}
                          className="w-full mt-3 py-2 px-3 rounded-xl surface-sub surface-row-hover ink-accent border border-theme text-xs font-semibold transition-colors text-center"
                        >
                          Open Fulfilment & AWB Console →
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* DOMAIN 3: CLIENT CARE & SUPPORT STREAM */}
              {canViewTickets && (overviewDomainFilter === "ALL" || overviewDomainFilter === "OPERATIONS") && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between border-b border-theme pb-2">
                    <div className="flex items-center gap-2">
                      <span className="text-base">⚙️</span>
                      <h3 className="font-bold text-sm ink-primary">Client Care & Support Telemetry</h3>
                      <span className="text-xs ink-secondary">({stats.openTicketsCount} Open Tickets)</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigateTo("CLIENT_CONCIERGE", "TICKETS")}
                      className="text-xs font-semibold ink-accent hover:underline"
                    >
                      Open Support Desk ({stats.openTicketsCount}) →
                    </button>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                    <div className="lg:col-span-12 p-5 rounded-2xl surface-card border border-theme space-y-4 shadow-sm">
                      <div className="flex items-center justify-between border-b border-theme pb-3">
                        <h4 className="font-semibold text-xs ink-primary uppercase tracking-wider">
                          Active Support Requests & Alterations
                        </h4>
                        <span className="text-[11px] ink-secondary">Click to reply directly</span>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {tickets
                          .filter((t) => t.status !== "RESOLVED")
                          .slice(0, 4)
                          .map((ticket) => (
                            <div
                              key={ticket.id}
                              onClick={() => {
                                setSelectedTicket(ticket);
                                navigateTo("CLIENT_CONCIERGE", "TICKETS");
                              }}
                              className="p-3.5 rounded-xl surface-sub border border-theme surface-row-hover transition-colors cursor-pointer flex items-center justify-between gap-3 text-xs"
                            >
                              <div className="space-y-1 min-w-0">
                                <div className="flex items-center gap-2">
                                  <span className="font-mono font-bold ink-primary">{ticket.ticketNumber}</span>
                                  <span
                                    className={`px-1.5 py-0.2 rounded text-[10px] font-bold ${
                                      ticket.priority === "URGENT"
                                        ? "badge-danger"
                                        : ticket.priority === "HIGH"
                                        ? "badge-warning"
                                        : "surface-sub ink-secondary border border-theme"
                                    }`}
                                  >
                                    {ticket.priority}
                                  </span>
                                  <span className="text-[10px] ink-accent truncate">
                                    {ticket.category.replace(/_/g, " ")}
                                  </span>
                                </div>
                                <p className="ink-primary font-medium truncate">{ticket.subject}</p>
                                <span className="text-[10px] ink-secondary block">
                                  {ticket.customerName} · {ticket.createdAt}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedTicket(ticket);
                                  navigateTo("CLIENT_CONCIERGE", "TICKETS");
                                }}
                                className="shrink-0 px-2.5 py-1 rounded surface-sub surface-row-hover ink-accent border border-theme text-[11px] font-semibold transition-colors"
                              >
                                Reply →
                              </button>
                            </div>
                          ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* DOMAIN 4: DEDICATED AUDIT TRAIL STREAM / TAB */}
              {canViewAudit && (overviewDomainFilter === "ALL" || overviewDomainFilter === "AUDIT") && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between border-b border-theme pb-2">
                    <div className="flex items-center gap-2">
                      <span className="text-base">📜</span>
                      <h3 className="font-bold text-sm ink-primary">Immutable Staff Governance & Audit Trail</h3>
                      <span className="text-xs ink-secondary">({auditLogs.length} Recorded Entries)</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigateTo("STUDIO_GOVERNANCE", "AUDIT")}
                      className="text-xs font-semibold ink-accent hover:underline"
                    >
                      Open Full Audit Tab ({auditLogs.length}) →
                    </button>
                  </div>

                  <div className="p-5 rounded-2xl surface-card border border-theme space-y-4 shadow-sm">
                    {/* Category Filter Pills & Search */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-theme pb-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {[
                          { id: "ALL", label: `All (${auditLogs.length})` },
                          { id: "ORDERS", label: `Orders (${auditCategoryCounts.ordersCount})` },
                          { id: "LOGISTICS", label: `Logistics (${auditCategoryCounts.logisticsCount})` },
                          { id: "SUPPORT", label: `Support (${auditCategoryCounts.supportCount})` },
                          { id: "PROPOSALS", label: `Quotes (${auditCategoryCounts.quoteCount})` },
                          { id: "SYSTEM", label: `System (${auditCategoryCounts.systemCount})` },
                        ].map((btn) => (
                          <button
                            key={btn.id}
                            type="button"
                            onClick={() => setOverviewAuditCategory(btn.id)}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                              overviewAuditCategory === btn.id
                                ? "btn-raised-primary shadow-xs"
                                : "surface-sub ink-secondary hover:opacity-90"
                            }`}
                          >
                            {btn.label}
                          </button>
                        ))}
                      </div>

                      <input
                  aria-label="Search audit actions, staff, ref..."
                  name="tav_search_audit_actions_staff_r_1"
                  id="tav-search-audit-actions-staff-r-1"
                        type="text"
                        placeholder="Search audit actions, staff, ref..."
                        value={overviewAuditSearch}
                        onChange={(e) => setOverviewAuditSearch(e.target.value)}
                        className="input-theme rounded-lg border px-3 py-1 text-xs w-full sm:w-60"
                      />
                    </div>

                    {filteredOverviewAuditLogs.length === 0 ? (
                      <div className="py-6 text-center text-xs ink-secondary">
                        No audit events match the selected category or query.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {filteredOverviewAuditLogs.slice(0, 6).map((log) => (
                          <div
                            key={log.id}
                            className="p-3 rounded-xl surface-sub border border-theme text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                          >
                            <div className="space-y-1 min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-bold ink-accent font-mono text-[11px]">{log.action}</span>
                                <span className="text-[10px] px-1.5 py-0.2 rounded surface-sub ink-secondary border border-theme">
                                  {log.entityType || "System"}
                                </span>
                                {log.entityId && (
                                  <span className="font-mono text-[10px] ink-primary">{log.entityId}</span>
                                )}
                              </div>
                              <p className="ink-secondary text-[11px] leading-relaxed">{log.details}</p>
                            </div>
                            <div className="text-right shrink-0">
                              <span className="text-[10px] ink-secondary block">{log.timestamp}</span>
                              <span className="text-[10px] font-semibold ink-success">By {log.staffName}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => navigateTo("STUDIO_GOVERNANCE", "AUDIT")}
                      className="w-full mt-2 py-2 px-3 rounded-xl surface-sub surface-row-hover ink-accent border border-theme text-xs font-semibold transition-colors text-center"
                    >
                      Open Full Audit Log ({auditLogs.length}) →
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        {/* TAB 2: ORDERS & PRODUCTION MANAGEMENT CONSOLE */}
        {activeTab === "CONSIGNMENTS" && consignmentsSubTab === "ORDERS" && (
          <div className="space-y-6">
            {/* Action Feedback Banner */}
            {actionFeedback && (
              <div
                className={`p-3.5 rounded-xl border text-xs flex items-center justify-between ${
                  actionFeedback.type === "error"
                    ? "bg-red-950/50 border-red-800/70 ink-danger"
                    : "bg-emerald-950/50 border-emerald-800/70 ink-success"
                }`}
              >
                <span>{actionFeedback.text}</span>
                <button
                type="button"
                  onClick={() => setActionFeedback(null)}
                  className="text-[11px] opacity-75 hover:opacity-100 ml-4"
                >
                  ✕
                </button>
              </div>
            )}

            {/* Header & Subtitle */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-theme">
              <div>
                <span className="text-[10px] uppercase font-bold ink-accent tracking-widest block">
                  Studio Atelier & Commercial Orchestration
                </span>
                <h2 className="text-xl font-bold ink-primary tracking-tight">Orders & Production Management</h2>
                <p className="text-xs ink-secondary">
                  End-to-end studio consignment ledger, craftsmanship milestone gating, balance collection, and direct workshop release controls.
                </p>
              </div>
              <div className="flex items-center gap-2.5 shrink-0">
                {canCreateQuote && (
                  <button
                    type="button"
                    onClick={() => setIsProposalModalOpen(true)}
                    className="btn-raised btn-raised-sand px-3 py-1.5 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <span>+</span>
                    <span>New Custom Quote</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleManualSync}
                  title="Refresh order telemetry immediately"
                  className="btn-raised btn-raised-neutral px-3 py-1.5 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <span>↻</span>
                  <span>Sync ({syncCountdown}s)</span>
                </button>
              </div>
            </div>

            {/* 4 Top-Tier Pulse Metric Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {/* Card 1: Active Pipeline Value */}
              <div className="p-5 rounded-2xl surface-card border border-theme space-y-1.5 shadow-sm">
                <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider ink-secondary">
                  <span>Active Pipeline Value</span>
                  <span className="ink-success font-mono text-[10px]">COMMITTED</span>
                </div>
                <p className="text-2xl font-bold ink-primary font-mono">
                  {formatPrice(ordersKpis.activePipelineValue)}
                </p>
                <p className="text-[11px] ink-secondary">
                  Across {ordersKpis.activeOrdersCount} live active consignments
                </p>
              </div>

              {/* Card 2: 75% Pre-Dispatch Balance Receivable */}
              <div className="p-5 rounded-2xl surface-card border border-theme space-y-1.5 shadow-sm">
                <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider ink-secondary">
                  <span>75% Balance Due</span>
                  <span className="ink-warning font-mono text-[10px]">PRE-AWB</span>
                </div>
                <p className="text-2xl font-bold ink-warning font-mono">
                  {formatPrice(ordersKpis.balanceReceivable)}
                </p>
                <p className="text-[11px] ink-secondary">
                  100% balance required before carrier booking
                </p>
              </div>

              {/* Card 3: MTO Grace Holds & Day 8 Gate */}
              <div
                onClick={() => setStatusFilter("CONFIRMED")}
                className="p-5 rounded-2xl surface-card border border-theme hover:border-theme surface-row-hover transition-all cursor-pointer group space-y-1.5 shadow-sm select-none"
              >
                <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider ink-secondary">
                  <span>MTO Grace Queue</span>
                  <span className="ink-accent opacity-0 group-hover:opacity-100 transition-opacity">Filter →</span>
                </div>
                <p className="text-2xl font-bold ink-accent font-mono">
                  {stats.activeGraceHoldsCount} Active Holds
                </p>
                <p className="text-[11px] ink-secondary">
                  {stats.minGraceDays !== null
                    ? stats.minGraceDays === 0
                      ? "Day 8 reached · Machining release ready"
                      : `${stats.minGraceDays} day(s) until workshop machining`
                    : stats.mtoGraceCount > 0
                    ? `${stats.mtoGraceCount} Day 8 unlocked · Ready for workshop`
                    : "No active grace holds"}
                </p>
              </div>

              {/* Card 4: Workshop Velocity & Fulfilment */}
              <div
                onClick={() => setStatusFilter("IN_PRODUCTION")}
                className="p-5 rounded-2xl surface-card border border-theme hover:border-theme surface-row-hover transition-all cursor-pointer group space-y-1.5 shadow-sm select-none"
              >
                <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider ink-secondary">
                  <span>Workshop Crafting</span>
                  <span className="ink-accent opacity-0 group-hover:opacity-100 transition-opacity">Filter →</span>
                </div>
                <p className="text-2xl font-bold ink-primary font-mono group-hover:opacity-90 transition-colors">
                  {stats.inProductionCount} in Workshop
                </p>
                <p className="text-[11px] ink-secondary">
                  {orders.filter((o) => o.status === "AWAITING_DISPATCH").length} Ready for AWB · {orders.filter((o) => o.status === "DISPATCHED").length} In Transit
                </p>
              </div>
            </div>

            {/* Visual Charts & Atelier Intelligence Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Left Column: Interactive Donut / Pie Chart */}
              <div className="lg:col-span-7 p-5 rounded-2xl surface-card border border-theme space-y-4 shadow-sm flex flex-col justify-between">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-theme pb-3">
                  <div>
                    <h3 className="font-semibold text-xs ink-primary uppercase tracking-wider flex items-center gap-1.5">
                      <span>📊</span>
                      <span>Consignment Composition & Distribution</span>
                    </h3>
                    <p className="text-[11px] ink-secondary">
                      Interactive visual breakdown of studio pieces by operational lifecycle or mode
                    </p>
                  </div>

                  {/* Donut Dimension Switcher */}
                  <div className="flex items-center gap-1 surface-inset p-1 rounded-xl border border-theme">
                    <button
                      type="button"
                      onClick={() => {
                        setOrdersDonutView("STATUS");
                        setHoveredDonutSlice(null);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold transition-colors ${
                        ordersDonutView === "STATUS"
                          ? "btn-raised-primary shadow-xs"
                          : "ink-secondary hover:opacity-90"
                      }`}
                    >
                      Lifecycle Gates
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setOrdersDonutView("MODE");
                        setHoveredDonutSlice(null);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold transition-colors ${
                        ordersDonutView === "MODE"
                          ? "btn-raised-primary shadow-xs"
                          : "ink-secondary hover:opacity-90"
                      }`}
                    >
                      Mode & Settlement
                    </button>
                  </div>
                </div>

                {/* Clear Filter Label Banner */}
                {(statusFilter !== "ALL" || modeFilter !== "ALL") && (
                  <div className="flex items-center justify-between px-3.5 py-2 rounded-xl badge-warning border border-theme-strong text-xs ink-warning">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold flex items-center gap-1.5">
                        <span>🔍</span>
                        <span>Filtered By:</span>
                      </span>
                      {statusFilter !== "ALL" && (
                        <span className="px-2 py-0.5 rounded-md surface-card font-mono text-[11px] font-bold border border-theme-strong ink-warning">
                          Status: {statusFilter.replace(/_/g, " ")}
                        </span>
                      )}
                      {modeFilter !== "ALL" && (
                        <span className="px-2 py-0.5 rounded-md surface-card text-[11px] font-bold border border-theme-strong ink-warning">
                          Mode: {modeFilter === "READY_STOCK" ? "Ready Stock" : "Made to Order"}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setStatusFilter("ALL");
                        setModeFilter("ALL");
                      }}
                      className="btn-raised btn-raised-sand px-2.5 py-1 text-[11px] font-semibold cursor-pointer flex items-center gap-1"
                      title="Clear all active chart filters"
                    >
                      <span>✕</span>
                      <span>Clear Filter</span>
                    </button>
                  </div>
                )}

                {/* SVG Donut Graphic + Legend */}
                <div className="flex flex-col sm:flex-row items-center justify-center gap-6 py-2">
                  {/* Donut SVG Ring */}
                  <div className="relative w-44 h-44 shrink-0 flex items-center justify-center">
                    {(() => {
                      const r = 38;
                      const circumference = 2 * Math.PI * r;
                      let accumulatedOffset = 0;

                      return (
                        <svg viewBox="0 0 100 100" className="w-44 h-44 transform -rotate-90">
                          {/* Track */}
                          <circle
                            cx="50"
                            cy="50"
                            r={r}
                            fill="transparent"
                            stroke={palette.track}
                            strokeWidth="13"
                          />
                          {/* Slices */}
                          {ordersDonutData.slices.map((slice) => {
                            const strokeLength = (slice.count / ordersDonutData.totalCount) * circumference;
                            const strokeGap = circumference - strokeLength;
                            const currentOffset = accumulatedOffset;
                            accumulatedOffset += strokeLength;

                            const isHovered = hoveredDonutSlice === slice.id;

                            return (
                              <circle
                                key={slice.id}
                                cx="50"
                                cy="50"
                                r={r}
                                fill="transparent"
                                stroke={slice.color}
                                strokeWidth={isHovered ? 17 : 13}
                                strokeDasharray={`${strokeLength} ${strokeGap}`}
                                strokeDashoffset={-currentOffset}
                                onMouseEnter={() => setHoveredDonutSlice(slice.id)}
                                onMouseLeave={() => setHoveredDonutSlice(null)}
                                onClick={() => {
                                  if ('statusKey' in slice && slice.statusKey) {
                                    setStatusFilter(slice.statusKey);
                                  } else if ('modeKey' in slice && slice.modeKey) {
                                    setModeFilter(slice.modeKey);
                                  }
                                }}
                                className="transition-all duration-300 cursor-pointer"
                                style={{
                                  opacity: hoveredDonutSlice && !isHovered ? 0.45 : 1,
                                }}
                              >
                                <title>{`${slice.label}: ${slice.count} (${slice.pct}%) - Click to filter`}</title>
                              </circle>
                            );
                          })}
                        </svg>
                      );
                    })()}

                    {/* Donut Center Hub Info */}
                    <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none select-none text-center px-4">
                      <span className="text-2xl font-mono font-bold ink-primary tracking-tight">
                        {hoveredDonutSlice
                          ? ordersDonutData.slices.find((s) => s.id === hoveredDonutSlice)?.count
                          : ordersDonutData.centerNumber}
                      </span>
                      <span className="text-[9px] uppercase font-bold ink-accent tracking-wider max-w-[85px] leading-tight mt-0.5 line-clamp-2">
                        {hoveredDonutSlice
                          ? ordersDonutData.slices.find((s) => s.id === hoveredDonutSlice)?.label
                          : ordersDonutData.centerLabel}
                      </span>
                    </div>
                  </div>

                  {/* Dynamic Legend List */}
                  <div className="flex-1 w-full space-y-1.5 max-h-48 overflow-y-auto pr-1">
                    {ordersDonutData.slices.map((slice) => {
                      const isHovered = hoveredDonutSlice === slice.id;
                      return (
                        <div
                          key={slice.id}
                          onMouseEnter={() => setHoveredDonutSlice(slice.id)}
                          onMouseLeave={() => setHoveredDonutSlice(null)}
                          onClick={() => {
                            if ('statusKey' in slice && slice.statusKey) {
                              setStatusFilter(slice.statusKey);
                            } else if ('modeKey' in slice && slice.modeKey) {
                              setModeFilter(slice.modeKey);
                            }
                          }}
                          className={`flex items-center justify-between p-1.5 rounded-lg text-xs cursor-pointer transition-all ${
                            isHovered ? "surface-sub ink-primary" : "hover:surface-sub ink-secondary"
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="h-2.5 w-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: slice.color }}
                            />
                            <span className="truncate text-[11px] font-medium">{slice.label}</span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-mono ink-primary text-[11px] font-bold">{slice.count}</span>
                            <span className="text-[10px] ink-muted font-mono">({slice.pct}%)</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="border-t border-theme pt-2 flex items-center justify-between text-[11px] ink-secondary">
                  <span>💡 Tip: Click any slice or legend item to filter the table below.</span>
                  <button
                    type="button"
                    onClick={() => {
                      setStatusFilter("ALL");
                      setModeFilter("ALL");
                      setOrderSearch("");
                    }}
                    className="ink-accent hover:underline text-[10px] font-semibold"
                  >
                    Reset All Filters
                  </button>
                </div>
              </div>

              {/* Right Column: Studio Production Protocols & Governance */}
              <div className="lg:col-span-5 p-5 rounded-2xl surface-card border border-theme space-y-3.5 shadow-sm flex flex-col justify-between">
                <div className="border-b border-theme pb-2.5">
                  <h3 className="font-semibold text-xs ink-primary uppercase tracking-wider flex items-center gap-1.5">
                    <span>🛡️</span>
                    <span>Studio Production Safeguards</span>
                  </h3>
                  <p className="text-[11px] ink-secondary">
                    Constitutional production milestones and payment settlement rules
                  </p>
                </div>

                <div className="space-y-2.5 text-xs">
                  {/* Protocol 1: 7-Day Grace Window */}
                  <div className="p-3 rounded-xl surface-sub border border-amber-900/30 space-y-1">
                    <div className="flex items-center justify-between ink-warning font-semibold text-[11px]">
                      <span className="flex items-center gap-1.5">
                        <span>⏳</span>
                        <span>TAV-06: 7-Day Grace & Cutoff Gate</span>
                      </span>
                      <span className="text-[10px] px-1.5 py-0.2 rounded badge-warning font-mono">
                        DAY 8 RELEASE
                      </span>
                    </div>
                    <p className="text-[11px] ink-secondary leading-relaxed">
                      Made-to-Order pieces hold for 7 calendar days (IST). Pre-production client specification alterations and 100% statutory cancellations are honored during Days 1–7. Workshop machining strictly commences on Day 8.
                    </p>
                  </div>

                  {/* Protocol 2: 100% Pre-Dispatch Balance */}
                  <div className="p-3 rounded-xl surface-sub border border-emerald-900/30 space-y-1">
                    <div className="flex items-center justify-between ink-success font-semibold text-[11px]">
                      <span className="flex items-center gap-1.5">
                        <span>🔒</span>
                        <span>100% Balance Gate Pre-AWB</span>
                      </span>
                      <span className="text-[10px] px-1.5 py-0.2 rounded badge-success font-mono">
                        25% / 75%
                      </span>
                    </div>
                    <p className="text-[11px] ink-secondary leading-relaxed">
                      MTO production commences upon 25% advance. Physical courier consignment booking is locked until the final 75% balance is verified settled. 1-click payment links can be sent directly to clients.
                    </p>
                  </div>

                  {/* Protocol 3: Insured Logistics */}
                  <div className="p-3 rounded-xl surface-sub border border-theme space-y-1">
                    <div className="flex items-center justify-between ink-secondary font-semibold text-[11px]">
                      <span className="flex items-center gap-1.5">
                        <span>📦</span>
                        <span>Insured Fragile Logistics</span>
                      </span>
                      <span className="text-[10px] px-1.5 py-0.2 rounded surface-sub border border-theme ink-accent font-mono">
                        AIR / SURFACE
                      </span>
                    </div>
                    <p className="text-[11px] ink-secondary leading-relaxed">
                    All shipments are dispatched via insured fragile freight &amp; white-glove courier transport with mandatory transit insurance and live tracking on /track.
                    </p>
                  </div>
                </div>

                <div className="pt-2 border-t border-theme flex items-center justify-between text-[11px]">
                  <span className="ink-secondary">Enabled PIN Zones: {stats.serviceablePinsCount}</span>
                  <button
                    type="button"
                    onClick={() => navigateTo("CONSIGNMENTS", "PRODUCTION")}
                    className="ink-accent hover:underline font-semibold"
                  >
                    Open Workshop Grace Queue →
                  </button>
                </div>
              </div>
            </div>

            {/* Filter & Search Bar */}
            <div className="space-y-3 p-4 rounded-2xl surface-card border border-theme">
              <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
                <div className="relative w-full sm:w-80">
                  <input
                  aria-label="Search order ref, client, city, PIN, phone..."
                  name="tav_search_order_ref_client_city_2"
                  id="tav-search-order-ref-client-city-2"
                    type="text"
                    placeholder="Search order ref, client, city, PIN, phone..."
                    value={orderSearch}
                    onChange={(e) => setOrderSearch(e.target.value)}
                    className="input-theme rounded-xl border pl-8 pr-4 py-2 text-xs w-full"
                  />
                  <span className="absolute left-2.5 top-2.5 ink-muted text-xs">🔍</span>
                </div>

                {/* Mode Selector */}
                <div className="flex items-center gap-2 self-start sm:self-auto">
                  {(["ALL", "READY_STOCK", "MADE_TO_ORDER"] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setModeFilter(m)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                        modeFilter === m
                          ? "btn-raised-primary shadow-xs"
                          : "surface-sub ink-secondary hover:opacity-90"
                      }`}
                    >
                      {m === "ALL" ? "All Modes" : m === "READY_STOCK" ? "Ready Stock" : "Made to Order"}
                    </button>
                  ))}
                </div>
              </div>

              {/* Status Filter Pills with Live Counts */}
              <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-theme">
                <span className="text-[10px] uppercase tracking-wider ink-secondary mr-1">Status:</span>
                {[
                  { id: "ALL", label: `All (${orders.length})` },
                  { id: "CONFIRMED", label: `Confirmed / Grace Hold (${orders.filter((o) => o.status === "CONFIRMED" || o.status === "GRACE_PERIOD_ACTIVE").length})` },
                  { id: "IN_PRODUCTION", label: `In Crafting (${stats.inProductionCount})` },
                  { id: "PRODUCTION_COMPLETED", label: `QC Completed (${orders.filter((o) => o.status === "PRODUCTION_COMPLETED").length})` },
                  { id: "AWAITING_DISPATCH", label: `Ready for AWB (${orders.filter((o) => o.status === "AWAITING_DISPATCH").length})` },
                  { id: "DISPATCHED", label: `In Transit (${orders.filter((o) => o.status === "DISPATCHED").length})` },
                  { id: "DELIVERED", label: `Delivered (${orders.filter((o) => o.status === "DELIVERED").length})` },
                  { id: "CANCELLED", label: `Cancelled (${stats.cancelledOrdersCount})` },
                ].map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setStatusFilter(st.id)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                      statusFilter === st.id
                        ? "surface-inset ink-primary"
                        : "surface-sub ink-secondary hover:opacity-90"
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Consignments Table with In-Line Operations Tray */}
            <div className="rounded-2xl border border-theme surface-card overflow-hidden shadow-sm">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="surface-sub border-b border-theme text-[11px] uppercase tracking-wider ink-secondary">
                    <tr>
                      <th className="py-3 px-4">Order Reference</th>
                      <th className="py-3 px-4">Mode & Works</th>
                      <th className="py-3 px-4">Client & Destination</th>
                      <th className="py-3 px-4">Financial Ledger</th>
                      <th className="py-3 px-4">Milestone</th>
                      <th className="py-3 px-4 text-right">Operations & Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-theme">
                    {filteredOrders.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-12 text-center text-xs ink-secondary space-y-1">
                          <p className="font-semibold ink-primary">No consignments match the current filter.</p>
                          <p className="text-[11px]">Adjust your search query or select another milestone filter above.</p>
                        </td>
                      </tr>
                    ) : (
                      filteredOrders.map((order) => {
                        const isCancelled = order.status === "CANCELLED" || order.status === "REFUNDED";
                        const isConfirmedAwaitingRelease = order.status === "CONFIRMED" || order.status === "GRACE_PERIOD_ACTIVE";
                        const isGraceWindowOpen = isConfirmedAwaitingRelease && (order.isGraceActive ?? (order.graceDaysRemaining ?? 0) > 0);

                        return (
                          <tr key={order.id} className="hover:surface-sub transition-colors">
                            {/* Column 1: Order Reference & Links */}
                            <td className="py-4 px-4 font-mono font-bold ink-primary">
                              <div className="flex items-center gap-1.5">
                                <span>{order.orderNumber}</span>
                                {isCancelled && (
                                  <span className="px-1.5 py-0.2 rounded text-[9px] font-bold badge-danger">
                                    CANCELLED
                                  </span>
                                )}
                              </div>
                              <span className="block text-[10px] font-normal ink-secondary">{order.placedAt}</span>

                              <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                                {order.quoteNumber && (
                                  <a
                                    href={getStorefrontUrl(`/quote/${order.quoteNumber}`)}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-block px-1.5 py-0.5 rounded text-[9px] font-mono badge-warning hover:bg-amber-900 transition-colors"
                                  >
                                    Quote: {order.quoteNumber} ↗
                                  </a>
                                )}
                                {isCancelled ? (
                                  <a
                                    href={getStorefrontUrl(`/orders/${order.id}/invoice?contact=${encodeURIComponent(order.email || "")}`)}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-block px-1.5 py-0.5 rounded text-[9px] font-semibold badge-success hover:bg-emerald-900 transition-colors"
                                    title="View official statutory GST Rule 53 Tax Credit Note"
                                  >
                                    Rule 53 CN 📄
                                  </a>
                                ) : (
                                  <a
                                    href={getStorefrontUrl(`/orders/${order.id}/invoice?contact=${encodeURIComponent(order.email || "")}`)}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-block px-1.5 py-0.5 rounded text-[9px] font-medium surface-sub ink-secondary hover:opacity-90 border border-theme transition-colors"
                                    title="View official studio tax invoice on storefront"
                                  >
                                    Invoice ↗
                                  </a>
                                )}
                              </div>
                            </td>

                            {/* Column 2: Mode & Works Ordered */}
                            <td className="py-4 px-4">
                              <span
                                className={`inline-block px-2 py-0.5 rounded text-[10px] font-semibold mb-1 ${
                                  order.mode === "READY_STOCK"
                                    ? "badge-info"
                                    : "badge-warning"
                                }`}
                              >
                                {order.mode === "READY_STOCK" ? "Ready Stock" : "Made to Order"}
                              </span>
                              <p className="text-[11px] ink-secondary line-clamp-2 leading-relaxed">
                                {order.items.map((i) => `${i.name} (×${i.quantity})`).join(", ")}
                              </p>
                            </td>

                            {/* Column 3: Client & Destination */}
                            <td className="py-4 px-4">
                              <p className="font-semibold ink-primary">{order.customerName}</p>
                              <p className="text-[11px] ink-secondary">
                                {order.city}, {order.state} ({order.pincode})
                              </p>
                              <span className="text-[10px] ink-muted block font-mono">{order.phone}</span>
                            </td>

                            {/* Column 4: Financial Ledger */}
                            <td className="py-4 px-4">
                              <p className="font-semibold ink-primary">{formatPrice(order.totalAmountRupees)}</p>
                              {isCancelled ? (
                                <>
                                  <p className="text-[11px] ink-danger font-semibold">
                                    Refund: {formatPrice(order.refund?.amountRupees ?? order.amountPaidRupees)}
                                  </p>
                                  <p className="text-[10px] ink-secondary font-mono truncate max-w-[130px]" title={order.refund?.reference || "REF-COMPLETED"}>
                                    {order.refund?.reference || "Refund Recorded"}
                                  </p>
                                </>
                              ) : (
                                <>
                                  <p className="text-[11px] ink-success">Paid: {formatPrice(order.amountPaidRupees)}</p>
                                  {order.balanceDueRupees > 0 ? (
                                    <p className="text-[11px] ink-warning font-medium">Due: {formatPrice(order.balanceDueRupees)}</p>
                                  ) : (
                                    <p className="text-[10px] ink-success">100% Settled</p>
                                  )}
                                </>
                              )}
                            </td>

                            {/* Column 5: Milestone / Status */}
                            <td className="py-4 px-3 whitespace-nowrap">
                              <span
                                className={`inline-block px-2.5 py-1 rounded-full text-[10px] font-semibold border ${
                                  isCancelled
                                    ? "badge-danger border-rose-800"
                                    : order.status === "CONFIRMED" || order.status === "GRACE_PERIOD_ACTIVE"
                                    ? "badge-warning border-amber-800"
                                    : order.status === "PRODUCTION_COMPLETED" || order.status === "AWAITING_DISPATCH"
                                    ? "badge-info border-sky-800"
                                    : order.status === "DISPATCHED"
                                    ? "badge-info border-indigo-800"
                                    : order.status === "DELIVERED"
                                    ? "badge-success border-emerald-800"
                                    : "surface-sub ink-primary border-theme"
                                }`}
                              >
                                {isCancelled
                                  ? "CANCELLED"
                                  : isConfirmedAwaitingRelease
                                  ? order.mode === "MADE_TO_ORDER"
                                    ? isGraceWindowOpen
                                      ? `Grace Day ${7 - (order.graceDaysRemaining ?? 0)}/7`
                                      : "Day 8 Release Ready"
                                    : "Ready to Pack"
                                  : order.status.replace(/_/g, " ")}
                              </span>
                              {order.awbNumber && (
                                <span className="block font-mono text-[9px] ink-secondary mt-1 truncate max-w-[120px]" title={order.awbNumber}>
                                  AWB: {order.awbNumber}
                                </span>
                              )}
                            </td>

                            {/* Column 6: Direct In-Line Operations Tray */}
                            <td className="py-4 px-3 text-right">
                              <div className="flex flex-wrap items-center justify-end gap-1.5 min-w-[175px]">
                                {/* 1-Click Copy Balance Link */}
                                {order.balanceDueRupees > 0 && !isCancelled && (
                                  <button
                                    type="button"
                                    onClick={() => handleCopyBalanceLink(order)}
                                    title="Copy 75% balance collection link for client"
                                    className="px-2.5 py-1 rounded-lg surface-sub surface-row-hover ink-accent border border-theme text-[11px] font-semibold transition-colors flex items-center gap-1 shrink-0"
                                  >
                                    <span>{copiedLinkOrderId === order.id ? "✓ Copied" : "Copy 75% Link"}</span>
                                  </button>
                                )}

                                {/* Workshop Release for MTO orders that concluded grace */}
                                {canViewWorkshop && order.mode === "MADE_TO_ORDER" && isConfirmedAwaitingRelease && (
                                  <button
                                    type="button"
                                    disabled={isGraceWindowOpen}
                                    onClick={() => handleReleaseToProduction(order.id)}
                                    title={
                                      isGraceWindowOpen
                                        ? `Locked during 7-day grace (${order.graceDaysRemaining}d remaining)`
                                        : "Release piece to workshop machining"
                                    }
                                    className="px-2.5 py-1 rounded-lg badge-warm ink-primary text-[11px] font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                                  >
                                    {isGraceWindowOpen
                                      ? `Locked (${order.graceDaysRemaining}d)`
                                      : "Release to Shop →"}
                                  </button>
                                )}

                                {/* Workshop QC Photos Trigger */}
                                {canViewWorkshop && !isCancelled && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setQcOrderModal(order);
                                      setQcNotesInput(order.qcNotes || "");
                                      setQcImageInput(parseQcImagesList(order.qcImages).join("\n"));
                                      setQcUploadError(null);
                                    }}
                                    title="Inspect or upload workshop QC inspection photos"
                                    className="px-2 py-1 rounded-lg surface-card ink-secondary border border-theme text-[11px] font-medium transition-colors shrink-0"
                                  >
                                    📷 QC ({parseQcImagesList(order.qcImages).length})
                                  </button>
                                )}

                                {/* Inspect Details Button */}
                                {/* Direct Credit Note Action for Cancelled Orders */}
                                {isCancelled && (
                                  <a
                                    href={getStorefrontUrl(`/orders/${order.id}/invoice?contact=${encodeURIComponent(order.email || "")}`)}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="btn-raised btn-raised-emerald px-2.5 py-1 text-[11px] font-bold shadow-xs flex items-center gap-1 shrink-0"
                                    title="Open and print statutory Rule 53 GST Credit Note"
                                  >
                                    <span>Rule 53 CN</span>
                                    <span>📄</span>
                                  </a>
                                )}

                                {/* Cancel & 100% Refund Button for Eligible Orders */}
                                {!isCancelled &&
                                  order.status !== "DISPATCHED" &&
                                  order.status !== "DELIVERED" &&
                                  isActionPermitted(currentStaff.role, "ORDER_CANCEL") && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setCancelOrderModal(order);
                                        setCancelOrderReason(
                                          order.mode === "MADE_TO_ORDER"
                                            ? "Statutory 7-day grace cooling cancellation (100% Pre-Production Refund)"
                                            : "Client requested design change / alteration (Consignment Re-brief)"
                                        );
                                        setCancelOrderUtr("");
                                        setCancelOrderGateway("PHONEPE_REFUND");
                                      }}
                                      className="btn-raised btn-raised-danger px-2.5 py-1 text-[11px] font-bold shadow-xs shrink-0"
                                      title="Cancel consignment and process 100% pre-production refund"
                                    >
                                      Cancel ✕
                                    </button>
                                  )}
                                {!isCancelled && (
                                  <button
                                    type="button"
                                    onClick={() => setDeliverySlipOrder(order)}
                                    className="btn-raised btn-raised-neutral px-2.5 py-1 text-[11px] shrink-0"
                                    title="Open Printable Delivery & Crating Slip"
                                  >
                                    Slip 📄
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setSelectedOrder(order)}
                                  className="btn-raised btn-raised-slate px-2.5 py-1 text-[11px] shrink-0"
                                >
                                  Inspect →
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: PRODUCTION & 7-DAY GRACE */}
        {activeTab === "CONSIGNMENTS" && consignmentsSubTab === "PRODUCTION" && (
          <div className="space-y-6">
            {actionFeedback && (
              <div
                className={`p-3.5 rounded-xl border text-xs flex items-center justify-between ${
                  actionFeedback.type === "error"
                    ? "bg-red-950/50 border-red-800/70 ink-danger"
                    : "bg-emerald-950/50 border-emerald-800/70 ink-success"
                }`}
              >
                <span>{actionFeedback.text}</span>
                <button
                type="button"
                  onClick={() => setActionFeedback(null)}
                  className="text-[11px] opacity-75 hover:opacity-100 ml-4"
                >
                  ✕
                </button>
              </div>
            )}

            {/* Header with Title & Aggregate Summary */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-theme pb-3">
              <div>
                <h2 className="text-base font-semibold ink-primary">Workshop Fabrication Queue &amp; 7-Day Grace Engine</h2>
                <p className="text-xs ink-secondary">
                  Statutory Day 0–7 customer cooling period, Day 8 physical machining gate, and craftsmanship tracking.
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="px-3 py-1 rounded-full surface-card border border-theme text-xs font-mono ink-accent">
                  {workshopKpis.graceLockedCount} in Grace Lock · {formatPrice(workshopKpis.totalActiveVolume)} Active MTO Volume
                </span>
              </div>
            </div>

            {/* Top 4 KPI Pulse Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-2xl surface-card border border-theme p-4 flex flex-col justify-between">
                <div className="flex items-center justify-between text-xs ink-secondary">
                  <span className="font-medium uppercase tracking-wider text-[10px]">Grace Period Hold</span>
                  <span className="text-base">⏳</span>
                </div>
                <div className="my-2">
                  <span className="text-2xl font-mono font-bold ink-warning">{workshopKpis.graceLockedCount}</span>
                </div>
                <div className="text-[11px] ink-secondary flex items-center justify-between">
                  <span>{formatPrice(workshopKpis.totalGraceVolume)} in cooling</span>
                  <span className="ink-warning font-mono">Day 0–7 Lock</span>
                </div>
              </div>

              <div className="rounded-2xl surface-card border border-theme p-4 flex flex-col justify-between">
                <div className="flex items-center justify-between text-xs ink-secondary">
                  <span className="font-medium uppercase tracking-wider text-[10px]">Earliest Release Gate</span>
                  <span className="text-base">🔓</span>
                </div>
                <div className="my-2">
                  <span className="text-2xl font-mono font-bold ink-accent">
                    {workshopKpis.minGraceDays !== null ? `${workshopKpis.minGraceDays} Days Left` : "None in Grace"}
                  </span>
                </div>
                <div className="text-[11px] ink-secondary flex items-center justify-between">
                  <span>{workshopKpis.earliestGraceOrder ? workshopKpis.earliestGraceOrder.orderNumber : "All clear"}</span>
                  <span className="ink-accent font-mono">{workshopKpis.earliestReleaseDate || "Day 8 Unlock"}</span>
                </div>
              </div>

              <div className="rounded-2xl surface-card border border-theme p-4 flex flex-col justify-between">
                <div className="flex items-center justify-between text-xs ink-secondary">
                  <span className="font-medium uppercase tracking-wider text-[10px]">In Workshop &amp; QC</span>
                  <span className="text-base">🔨</span>
                </div>
                <div className="my-2">
                  <span className="text-2xl font-mono font-bold ink-success">{workshopKpis.inWorkshopCount}</span>
                </div>
                <div className="text-[11px] ink-secondary">
                  <span>Physical crafting &amp; QC passed pieces</span>
                </div>
              </div>

              <div className="rounded-2xl surface-card border border-theme p-4 flex flex-col justify-between">
                <div className="flex items-center justify-between text-xs ink-secondary">
                  <span className="font-medium uppercase tracking-wider text-[10px]">Courier PIN Feasibility</span>
                  <span className="text-base">🚚</span>
                </div>
                <div className="my-2">
                  <span className="text-2xl font-mono font-bold ink-success">{workshopKpis.feasibilityRate}%</span>
                </div>
                <div className="text-[11px] ink-secondary flex items-center justify-between">
                  <span>Destination zones verified</span>
                  <span className="ink-success font-semibold">TAV-06 Compliant</span>
                </div>
              </div>
            </div>

            {/* Visual Intelligence Grid: Interactive Donut + Workshop Governance Card */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Interactive Donut Chart (7 cols) */}
              <div className="lg:col-span-7 rounded-2xl surface-card border border-theme p-5 flex flex-col justify-between space-y-4">
                <div className="flex items-center justify-between border-b border-theme pb-3">
                  <div>
                    <h3 className="text-sm font-semibold ink-primary">{workshopDonutData.title}</h3>
                    <p className="text-[11px] ink-secondary">Click any slice to filter workshop queue</p>
                  </div>
                  <div className="flex items-center gap-1 surface-inset p-1 rounded-xl border border-theme">
                    <button
                      type="button"
                      onClick={() => {
                        setWorkshopDonutView("PIPELINE");
                        setHoveredWorkshopSlice(null);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold transition-colors ${
                        workshopDonutView === "PIPELINE"
                          ? "btn-raised-primary shadow-xs"
                          : "ink-secondary hover:opacity-90"
                      }`}
                    >
                      Lifecycle ({workshopKpis.totalMtoCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setWorkshopDonutView("BALANCE");
                        setHoveredWorkshopSlice(null);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold transition-colors ${
                        workshopDonutView === "BALANCE"
                          ? "btn-raised-primary shadow-xs"
                          : "ink-secondary hover:opacity-90"
                      }`}
                    >
                      Payment Gate ({workshopKpis.totalMtoCount})
                    </button>
                  </div>
                </div>

                {/* Clear Filter Label Banner */}
                {workshopFilter !== "ALL" && (
                  <div className="flex items-center justify-between px-3.5 py-2 rounded-xl badge-warning border border-theme-strong text-xs ink-warning">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold flex items-center gap-1.5">
                        <span>🔍</span>
                        <span>Filtered By:</span>
                      </span>
                      <span className="px-2 py-0.5 rounded-md surface-card font-mono text-[11px] font-bold border border-theme-strong ink-warning">
                        Stage: {workshopFilter.replace(/_/g, " ")}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setWorkshopFilter("ALL")}
                      className="btn-raised btn-raised-sand px-2.5 py-1 text-[11px] font-semibold cursor-pointer flex items-center gap-1"
                      title="Clear active workshop filter"
                    >
                      <span>✕</span>
                      <span>Clear Filter</span>
                    </button>
                  </div>
                )}

                <div className="flex flex-col sm:flex-row items-center justify-around gap-6 py-2">
                  {/* SVG Donut Visual */}
                  <div className="relative w-44 h-44 shrink-0 flex items-center justify-center">
                    {(() => {
                      const r = 38;
                      const c = 2 * Math.PI * r;
                      let accumulatedPct = 0;
                      return (
                        <svg className="w-full h-full -rotate-90 transform" viewBox="0 0 100 100">
                          <circle
                            cx="50"
                            cy="50"
                            r={r}
                            fill="transparent"
                            stroke={palette.track}
                            strokeWidth="13"
                          />
                          {workshopDonutData.slices.map((slice) => {
                            const strokeLength = (slice.pct / 100) * c;
                            const strokeGap = c - strokeLength;
                            const currentOffset = (accumulatedPct / 100) * c;
                            accumulatedPct += slice.pct;
                            const isHovered = hoveredWorkshopSlice === slice.id;

                            return (
                              <circle
                                key={slice.id}
                                cx="50"
                                cy="50"
                                r={r}
                                fill="transparent"
                                stroke={slice.color}
                                strokeWidth={isHovered ? 17 : 13}
                                strokeDasharray={`${strokeLength} ${strokeGap}`}
                                strokeDashoffset={-currentOffset}
                                onMouseEnter={() => setHoveredWorkshopSlice(slice.id)}
                                onMouseLeave={() => setHoveredWorkshopSlice(null)}
                                onClick={() => {
                                  if ('filterKey' in slice && slice.filterKey) {
                                    setWorkshopFilter(slice.filterKey as any);
                                  }
                                }}
                                className="transition-all duration-300 cursor-pointer"
                                style={{
                                  opacity: hoveredWorkshopSlice && !isHovered ? 0.45 : 1,
                                }}
                              >
                                <title>{`${slice.label}: ${slice.count} (${slice.pct}%) - Click to filter`}</title>
                              </circle>
                            );
                          })}
                        </svg>
                      );
                    })()}

                    {/* Donut Center Hub Info */}
                    <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none select-none text-center px-4">
                      <span className="text-2xl font-mono font-bold ink-primary tracking-tight">
                        {hoveredWorkshopSlice
                          ? workshopDonutData.slices.find((s) => s.id === hoveredWorkshopSlice)?.count
                          : workshopDonutData.centerNumber}
                      </span>
                      <span className="text-[9px] uppercase font-bold ink-accent tracking-wider max-w-[85px] leading-tight mt-0.5 line-clamp-2">
                        {hoveredWorkshopSlice
                          ? workshopDonutData.slices.find((s) => s.id === hoveredWorkshopSlice)?.label
                          : workshopDonutData.centerLabel}
                      </span>
                    </div>
                  </div>

                  {/* Dynamic Legend List */}
                  <div className="flex-1 w-full space-y-1.5 max-h-48 overflow-y-auto pr-1">
                    {workshopDonutData.slices.map((slice) => {
                      const isHovered = hoveredWorkshopSlice === slice.id;
                      return (
                        <div
                          key={slice.id}
                          onMouseEnter={() => setHoveredWorkshopSlice(slice.id)}
                          onMouseLeave={() => setHoveredWorkshopSlice(null)}
                          onClick={() => {
                            if ('filterKey' in slice && slice.filterKey) {
                              setWorkshopFilter(slice.filterKey as any);
                            }
                          }}
                          className={`flex items-center justify-between p-1.5 rounded-lg text-xs cursor-pointer transition-all ${
                            isHovered ? "surface-sub ink-primary" : "hover:surface-sub ink-secondary"
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="h-2.5 w-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: slice.color }}
                            />
                            <span className="truncate text-[11px] font-medium">{slice.label}</span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-mono ink-primary text-[11px] font-bold">{slice.count}</span>
                            <span className="text-[10px] ink-muted font-mono">({slice.pct}%)</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Studio Workshop Governance Card (5 cols) */}
              <div className="lg:col-span-5 rounded-2xl surface-card border border-theme p-5 space-y-3.5">
                <div className="border-b border-theme pb-2.5">
                  <h3 className="text-sm font-semibold ink-primary">TAV-06 Workshop Governance</h3>
                  <p className="text-[11px] ink-secondary">Confirmation cooling window &amp; craftsmanship rules</p>
                </div>
                <div className="space-y-2.5 text-xs">
                  <div className="p-2.5 rounded-xl surface-sub border border-theme flex gap-2.5">
                    <span className="ink-accent font-mono font-bold text-xs shrink-0 mt-0.5">01</span>
                    <div>
                      <strong className="ink-primary block text-[11px]">7-Calendar-Day Customer Cooling</strong>
                      <p className="text-[10px] ink-secondary leading-relaxed">
                        Order confirmation date = Day 0 (local IST). Patrons retain statutory 100% full refund rights or finish/dimension modification privileges through Day 7.
                      </p>
                    </div>
                  </div>

                  <div className="p-2.5 rounded-xl surface-sub border border-theme flex gap-2.5">
                    <span className="ink-accent font-mono font-bold text-xs shrink-0 mt-0.5">02</span>
                    <div>
                      <strong className="ink-primary block text-[11px]">Day 8 Automatic Machining Gate</strong>
                      <p className="text-[10px] ink-secondary leading-relaxed">
                        Physical workshop release button remains hard-locked during the grace period. Release automatically unlocks at 00:00 IST on Day 8 upon cooling expiry.
                      </p>
                    </div>
                  </div>

                  <div className="p-2.5 rounded-xl surface-sub border border-theme flex gap-2.5">
                    <span className="ink-accent font-mono font-bold text-xs shrink-0 mt-0.5">03</span>
                    <div>
                      <strong className="ink-primary block text-[11px]">Pre-Production 100% Refund Guarantee</strong>
                      <p className="text-[10px] ink-secondary leading-relaxed">
                        Pre-machining cancellations are settled in full without restocking fees. Bank UTR is recorded immediately in the order audit ledger.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Search Bar, Filter Pills & Sorter Tray */}
            <div className="rounded-2xl surface-card border border-theme p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                {/* Status Filter Pills */}
                <div className="flex items-center gap-1.5 flex-wrap text-xs">
                  <span className="text-[10px] uppercase font-bold ink-muted tracking-wider mr-1">Filter:</span>
                  {(
                    [
                      { id: "ALL", label: `All MTO (${workshopKpis.totalMtoCount})` },
                      { id: "GRACE_LOCKED", label: `Grace Locked (${workshopKpis.graceLockedCount})` },
                      { id: "RELEASE_ELIGIBLE", label: `Day 8 Release Ready (${workshopKpis.releaseEligibleCount})` },
                      { id: "IN_WORKSHOP", label: `In Workshop & QC (${workshopKpis.inWorkshopCount})` },
                      { id: "CANCELLED", label: `Pre-Prod Cancelled (${workshopKpis.cancelledCount})` },
                    ] as const
                  ).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setWorkshopFilter(st.id as any)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                        workshopFilter === st.id
                          ? "btn-raised-primary shadow-xs"
                          : "surface-inset ink-secondary hover:opacity-90 border border-theme"
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2 flex-1 max-w-md min-w-[280px]">
                  {/* Search Input */}
                  <div className="relative flex-1">
                    <input
                  aria-label="Search order #, patron, edition, PIN..."
                  name="tav_search_order_patron_edition__3"
                  id="tav-search-order-patron-edition--3"
                      type="text"
                      placeholder="Search order #, patron, edition, PIN..."
                      value={workshopSearchQuery}
                      onChange={(e) => setWorkshopSearchQuery(e.target.value)}
                      className="input-theme w-full rounded-xl border px-3.5 py-1.5 text-xs"
                    />
                    {workshopSearchQuery && (
                      <button
                        type="button"
                        onClick={() => setWorkshopSearchQuery("")}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs ink-secondary hover:opacity-90"
                      >
                        ✕
                      </button>
                    )}
                  </div>

                  {/* Sorter Dropdown */}
                  <select
                  aria-label="workshopSortBy"
                  name="tav_workshopsortby_4"
                  id="tav-workshopsortby-4"
                    value={workshopSortBy}
                    onChange={(e) => setWorkshopSortBy(e.target.value as any)}
                    className="input-theme rounded-xl border px-2.5 py-1.5 text-xs"
                  >
                    <option value="GRACE_ASC">Sort: Grace (Shortest First)</option>
                    <option value="GRACE_DESC">Sort: Grace (Longest First)</option>
                    <option value="DATE_DESC">Sort: Date (Newest First)</option>
                    <option value="AMOUNT_DESC">Sort: Value (Highest First)</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Workshop Queue Cards Grid */}
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs ink-secondary">
                <div className="flex items-center gap-3">
                  <span>Showing {filteredWorkshopOrders.length} of {workshopKpis.totalMtoCount} Made-to-Order consignments</span>
                  <div className="flex items-center rounded-lg surface-inset p-0.5 border border-theme text-[11px]">
                    <button
                      type="button"
                      onClick={() => setWorkshopPipelineView("ACTIONABLE_ONLY")}
                      className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                        workshopPipelineView === "ACTIONABLE_ONLY"
                          ? "btn-raised-primary shadow-xs"
                          : "ink-secondary hover:opacity-90"
                      }`}
                      title="Only show consignments eligible for foundry casting (grace cleared)"
                    >
                      ● Actionable Only ({orders.filter((o) => o.mode === "MADE_TO_ORDER" && !(o.isGraceActive ?? ((o.graceDaysRemaining ?? 0) > 0))).length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setWorkshopPipelineView("FULL_PIPELINE")}
                      className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                        workshopPipelineView === "FULL_PIPELINE"
                          ? "btn-raised-primary shadow-xs"
                          : "ink-secondary hover:opacity-90"
                      }`}
                      title="Show all made-to-order consignments including active grace periods"
                    >
                      ○ Full Pipeline ({orders.filter((o) => o.mode === "MADE_TO_ORDER").length})
                    </button>
                  </div>
                </div>
                {workshopFilter !== "ALL" || workshopSearchQuery ? (
                  <button
                    type="button"
                    onClick={() => {
                      setWorkshopFilter("ALL");
                      setWorkshopSearchQuery("");
                    }}
                    className="ink-accent hover:underline"
                  >
                    Reset filters
                  </button>
                ) : null}
              </div>

              {filteredWorkshopOrders.length === 0 ? (
                <div className="py-12 text-center text-xs ink-secondary surface-card rounded-2xl border border-theme space-y-1">
                  <p className="font-semibold ink-primary">No orders matching this workshop filter.</p>
                  <p className="text-[11px]">All made-to-order consignments in this category are clear.</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                  {filteredWorkshopOrders.map((order) => {
                    const isCancelled = order.status === "CANCELLED" || order.status === "REFUNDED";
                    const isConfirmedAwaitingRelease =
                      order.status === "CONFIRMED" || order.status === "GRACE_PERIOD_ACTIVE";
                    const isGraceWindowOpen =
                      isConfirmedAwaitingRelease &&
                      (order.isGraceActive ?? (order.graceDaysRemaining ?? 0) > 0);
                    const matchedPin = pincodes.find((p) => p.pincode === order.pincode);
                    const isPinFeasible = matchedPin ? matchedPin.isServiceable : false;
                    const daysRemaining = Math.max(0, order.graceDaysRemaining ?? 0);
                    const daysElapsed = Math.min(7, Math.max(0, 7 - daysRemaining));

                    return (
                      <div
                        key={order.id}
                        className={`p-5 rounded-2xl border space-y-4 transition-all ${
                          isCancelled
                            ? "surface-card border-red-900/50"
                            : isGraceWindowOpen
                            ? "surface-card border-amber-800/60 shadow-lg shadow-amber-950/10"
                            : "surface-card border-theme"
                        }`}
                      >
                        {/* Order Header */}
                        <div className="flex items-center justify-between border-b border-theme pb-3">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-bold ink-primary text-sm">{order.orderNumber}</span>
                              <span className="text-[9px] font-mono px-1.5 py-0.2 rounded surface-inset ink-secondary border border-theme">
                                MTO
                              </span>
                            </div>
                            <p className="text-xs ink-secondary mt-0.5">
                              {order.customerName} · {order.city} (PIN {order.pincode})
                            </p>
                          </div>
                          <span
                            className={`px-2.5 py-1 rounded-full text-[10px] font-semibold uppercase tracking-wider border ${
                              isCancelled
                                ? "badge-danger border-red-800"
                                : isGraceWindowOpen
                                ? "badge-warning border-amber-800"
                                : order.status === "PRODUCTION_COMPLETED"
                                ? "badge-success border-emerald-800"
                                : "badge-info border-sky-800"
                            }`}
                          >
                            {isCancelled ? "Cancelled & Refunded" : order.status}
                          </span>
                        </div>

                        {/* 5-Stage Workshop Lifecycle Stepper */}
                        {!isCancelled && (() => {
                          const stepIdx =
                            order.status === "AWAITING_DISPATCH" || order.status === "DISPATCHED" || order.status === "DELIVERED"
                              ? 4
                              : order.status === "PRODUCTION_COMPLETED" || parseQcImagesList(order.qcImages).length > 0
                              ? 3
                              : order.status === "IN_PRODUCTION" || order.status === "WORKSHOP_CRAFTING"
                              ? 2
                              : !isGraceWindowOpen
                              ? 1
                              : 0;
                          const steps = ["1. Grace Hold", "2. Ready to Craft", "3. Crafting", "4. QC Review", "5. Ready for Packing"];
                          return (
                            <div className="grid grid-cols-5 gap-1 p-2 rounded-xl surface-inset text-[9.5px] font-semibold text-center">
                              {steps.map((label, idx) => (
                                <div
                                  key={label}
                                  className={`px-1.5 py-1 rounded-lg truncate ${
                                    idx === stepIdx
                                      ? "badge-warm font-bold border border-theme-strong"
                                      : idx < stepIdx
                                      ? "badge-success opacity-90"
                                      : "ink-muted opacity-70"
                                  }`}
                                  title={label}
                                >
                                  {label}
                                </div>
                              ))}
                            </div>
                          );
                        })()}

                        {/* Visual 7-Day Grace Timeline Progress Step Bar */}
                        <div className="p-3.5 rounded-xl surface-inset border border-theme space-y-2">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-[11px] ink-primary flex items-center gap-1.5">
                              <span>⏱ 7-Day Customer Grace Window</span>
                            </span>
                            <span
                              className={`text-[11px] font-mono font-bold ${
                                isCancelled
                                  ? "ink-danger"
                                  : isGraceWindowOpen
                                  ? "ink-warning"
                                  : isConfirmedAwaitingRelease
                                  ? "ink-success"
                                  : "ink-success"
                              }`}
                            >
                              {isCancelled
                                ? "Pre-Production Cancelled"
                                : isGraceWindowOpen
                                ? `${daysRemaining}d Left (Day ${daysElapsed}/7)`
                                : isConfirmedAwaitingRelease
                                ? "Day 8 Reached · Unlock Active"
                                : "Grace Concluded · Machining Active"}
                            </span>
                          </div>

                          {/* 7-Segment Step Bar */}
                          <div className="grid grid-cols-8 gap-1.5 pt-1">
                            {[1, 2, 3, 4, 5, 6, 7].map((dayNum) => {
                              const isCompletedDay = !isCancelled && dayNum <= daysElapsed;
                              const isCurrentDay = !isCancelled && isGraceWindowOpen && dayNum === daysElapsed + 1;
                              return (
                                <div key={dayNum} className="space-y-1">
                                  <div
                                    className={`h-2 rounded-full transition-all ${
                                      isCancelled
                                        ? "bg-rose-500/70"
                                        : isCompletedDay
                                        ? "bg-amber-500"
                                        : isCurrentDay
                                        ? "bg-amber-400 animate-pulse"
                                        : "surface-sub"
                                    }`}
                                  />
                                  <span className="text-[9px] ink-muted block text-center font-mono">D{dayNum}</span>
                                </div>
                              );
                            })}
                            {/* Day 8 Unlock Gate */}
                            <div className="space-y-1">
                              <div
                                className={`h-2 rounded-full transition-all ${
                                  isCancelled
                                    ? "bg-rose-500/70"
                                    : !isGraceWindowOpen
                                    ? "badge-success"
                                    : "surface-sub"
                                }`}
                              />
                              <span className="text-[9px] ink-success font-bold block text-center font-mono">D8 🔓</span>
                            </div>
                          </div>

                          <div className="text-[10px] ink-muted flex items-center justify-between pt-0.5">
                            <span>
                              {isGraceWindowOpen && order.releaseEligibleDate
                                ? `Release unlocks automatically: ${order.releaseEligibleDate}`
                                : isCancelled
                                ? "Statutory cooling refund settled"
                                : "Physical fabrication authorized"}
                            </span>
                            <span>Day 0: {order.placedAt ? new Date(order.placedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : "Confirmed"}</span>
                          </div>
                        </div>

                        {/* Ordered Works Specifications */}
                        <div className="space-y-1.5 text-xs">
                          <strong className="ink-primary block text-[11px] uppercase tracking-wider ink-secondary">
                            Bespoke Fabrication Specifications:
                          </strong>
                          <div className="rounded-xl border border-theme surface-inset p-2.5 space-y-1 divide-y divide-theme">
                            {order.items.map((i, idx) => (
                              <div key={idx} className="flex items-center justify-between text-xs pt-1 first:pt-0">
                                <div>
                                  <span className="ink-primary font-medium">{i.name}</span>
                                  <span className="text-[10px] ink-accent block">Studio Bespoke Edition</span>
                                </div>
                                <div className="text-right font-mono">
                                  <span className="ink-primary text-xs font-bold">Qty {i.quantity}</span>
                                  <span className="text-[10px] ink-muted block">{formatPrice(i.priceRupees)}</span>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>

                        {/* Commercial & Courier Feasibility Checklist */}
                        <div className="p-3.5 rounded-xl surface-sub border border-theme space-y-2 text-xs">
                          <div className="flex justify-between ink-secondary">
                            <span>Verified Advance Paid:</span>
                            <span className="font-semibold ink-success font-mono">{formatPrice(order.amountPaidRupees)}</span>
                          </div>
                          <div className="flex justify-between ink-secondary">
                            <span>Pre-Dispatch Balance:</span>
                            <span className="font-semibold ink-primary font-mono">
                              {order.balanceDueRupees <= 0 ? "₹0 (100% Settled)" : formatPrice(order.balanceDueRupees)}
                            </span>
                          </div>
                          <div className="flex justify-between ink-secondary pt-1 border-t border-theme">
                            <span>Destination PIN Feasibility:</span>
                            <span className={`font-semibold ${isPinFeasible ? "ink-success" : "ink-warning"}`}>
                              {isPinFeasible ? `✓ Verified (${matchedPin?.zoneCode || "Active PIN"})` : "⚠ Review PIN Feasibility"}
                            </span>
                          </div>
                        </div>

                        {/* Action Buttons */}
                        <div className="space-y-2 pt-1 border-t border-theme">
                          {isCancelled ? (
                            <div className="w-full text-center py-2 text-xs ink-danger font-semibold bg-red-950/20 border border-red-800/40 rounded-xl">
                              Pre-Production Cancellation Completed · 100% Refund Issued
                            </div>
                          ) : isConfirmedAwaitingRelease ? (
                            <div className="space-y-2">
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleReleaseToProduction(order.id)}
                                  disabled={isGraceWindowOpen}
                                  title={
                                    isGraceWindowOpen
                                      ? `Hard TAV-06 Gate: Production blocked until Day 8 (${order.releaseEligibleDate || "grace expiry"}).`
                                      : "Authorize workshop physical machining"
                                  }
                                  className="flex-1 py-2 rounded-xl btn-raised-primary shadow-xs font-semibold text-xs transition-colors shadow-sm disabled:opacity-45 disabled:cursor-not-allowed"
                                >
                                  {isGraceWindowOpen
                                    ? `Locked in Grace (${daysRemaining}d left)`
                                    : "✓ Authorize Foundry Casting →"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleCancelOrder(order.id)}
                                  className="py-2 px-3 rounded-xl border border-red-800/60 ink-danger font-semibold text-xs hover:bg-red-950/40 transition-colors"
                                  title="Cancel order during grace with statutory 100% refund"
                                >
                                  100% Refund
                                </button>
                              </div>
                              {isGraceWindowOpen && (
                                <p className="text-[10px] ink-warning text-center">
                                  TAV-06 Cooling Gate: Machining unlocks automatically on Day 8 ({order.releaseEligibleDate || "grace end"}).
                                </p>
                              )}
                            </div>
                          ) : (
                            <div className="space-y-2">
                              <div className="w-full text-center py-2 text-xs ink-success font-semibold badge-success px-2 py-0.5 rounded/40 rounded-xl">
                                ✓{" "}
                                {order.status === "PRODUCTION_COMPLETED"
                                  ? "QC Passed & Completed"
                                  : order.status === "AWAITING_DISPATCH"
                                  ? "QC Passed · 100% Paid · Awaiting Dispatch"
                                  : order.status === "DISPATCHED" || order.status === "DELIVERED"
                                  ? `Consignment ${order.status}`
                                  : "Machining in Progress in Tavistra Workshop"}
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  setQcOrderModal(order);
                                  setQcNotesInput(order.qcNotes || "");
                                  setQcImageInput(parseQcImagesList(order.qcImages).join("\n"));
                                  setQcUploadError(null);
                                }}
                                className="w-full py-2 rounded-xl surface-sub border border-theme text-xs font-semibold ink-primary surface-row-hover transition-colors flex items-center justify-center gap-2"
                              >
                                <svg className="w-3.5 h-3.5 ink-accent" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
                                </svg>
                                <span>
                                  {parseQcImagesList(order.qcImages).length > 0
                                    ? `Manage QC Photos (${parseQcImagesList(order.qcImages).length}) & Notes`
                                    : "Upload Workshop QC Photos & Review"}
                                </span>
                              </button>
                            </div>
                          )}

                          {/* In-place Inspect Order Button */}
                          <div className="flex justify-end pt-1">
                            <button
                              type="button"
                              onClick={() => setSelectedOrder(order)}
                              className="text-xs ink-accent hover:underline flex items-center gap-1 font-semibold"
                              title="Inspect full order dossier in-place"
                            >
                              <span>Inspect Full Consignment Dossier ↗</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 4: DISPATCH & AWB */}
        {activeTab === "FULFILLMENT" && fulfillmentSubTab === "DISPATCH" && (
          <div className="space-y-6">
            {/* Action Feedback Banner */}
            {actionFeedback && (
              <div
                className={`p-3.5 rounded-xl border text-xs flex items-center justify-between ${
                  actionFeedback.type === "error"
                    ? "bg-red-950/50 border-red-800/70 ink-danger"
                    : "bg-emerald-950/50 border-emerald-800/70 ink-success"
                }`}
              >
                <span>{actionFeedback.text}</span>
                <button
                type="button"
                  onClick={() => setActionFeedback(null)}
                  className="text-[11px] opacity-75 hover:opacity-100 ml-4"
                >
                  ✕
                </button>
              </div>
            )}

            {/* Datalist for dynamic carrier suggestions without vendor lock-in */}
            <datalist id="carrier-suggestions">
              {allKnownCarriers.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>

            {/* Header with Title and Global Actions */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-theme pb-4 gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-semibold ink-primary">Logistics, Consignments & AWB Desk</h2>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold surface-sub ink-accent border border-theme">
                    Non-Locked Carrier Architecture
                  </span>
                </div>
                <p className="text-xs ink-secondary mt-0.5">
                  Dynamic multi-carrier consignment routing, live Air Waybill tracking assignment, and statutory 100% pre-dispatch payment verification.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => syncBackendData()}
                  className="px-3.5 py-1.5 rounded-xl surface-card border border-theme hover:border-theme text-xs font-semibold ink-primary hover:surface-sub transition-colors flex items-center gap-1.5"
                >
                  <svg className="w-3.5 h-3.5 ink-accent" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                  </svg>
                  Sync Consignments
                </button>
              </div>
            </div>

            {/* 4 Top Metric Pulse Cards */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {/* Card 1: In Transit (Live AWBs) */}
              <div
                onClick={() => setDispatchStatusFilter("TRANSIT")}
                className={`p-4 rounded-2xl surface-card border transition-all cursor-pointer ${
                  dispatchStatusFilter === "TRANSIT"
                    ? "border-theme-strong ring-1 ring-1 ring-1 ring-current/25"
                    : "border-theme hover:border-theme"
                }`}
              >
                <span className="text-[10px] uppercase font-bold ink-secondary tracking-wider block">In Transit (Live AWBs)</span>
                <span className="text-2xl font-mono font-bold ink-success mt-1 block">
                  {dispatchKpis.inTransitCount}
                </span>
                <div className="text-[11px] ink-secondary mt-0.5 flex items-center justify-between">
                  <span>{formatPrice(dispatchKpis.inTransitValue)}</span>
                  <span className="ink-success font-medium">On Road / Air</span>
                </div>
              </div>

              {/* Card 2: Ready for AWB & Crating */}
              <div
                onClick={() => setDispatchStatusFilter("READY_AWB")}
                className={`p-4 rounded-2xl surface-card border transition-all cursor-pointer ${
                  dispatchStatusFilter === "READY_AWB"
                    ? "border-theme-strong ring-1 ring-1 ring-1 ring-current/25"
                    : "border-theme hover:border-theme"
                }`}
              >
                <span className="text-[10px] uppercase font-bold ink-secondary tracking-wider block">Ready for AWB & Crating</span>
                <span className="text-2xl font-mono font-bold ink-info mt-1 block">
                  {dispatchKpis.readyAwbCount}
                </span>
                <div className="text-[11px] ink-secondary mt-0.5 flex items-center justify-between">
                  <span>{formatPrice(dispatchKpis.readyAwbValue)}</span>
                  <span className="ink-info font-medium">100% Settled</span>
                </div>
              </div>

              {/* Card 3: Pre-Dispatch Payment Gate */}
              <div
                onClick={() => setDispatchStatusFilter("BLOCKED")}
                className={`p-4 rounded-2xl surface-card border transition-all cursor-pointer ${
                  dispatchStatusFilter === "BLOCKED"
                    ? "border-theme-strong ring-1 ring-1 ring-1 ring-current/25"
                    : "border-theme hover:border-theme"
                }`}
              >
                <span className="text-[10px] uppercase font-bold ink-secondary tracking-wider block">Payment Gate Blocked</span>
                <span className="text-2xl font-mono font-bold ink-warning mt-1 block">
                  {dispatchKpis.paymentBlockedCount}
                </span>
                <div className="text-[11px] ink-secondary mt-0.5 flex items-center justify-between">
                  <span>{formatPrice(dispatchKpis.blockedBalanceTotal)}</span>
                  <span className="ink-warning font-medium">75% Due</span>
                </div>
              </div>

              {/* Card 4: PIN Serviceability Health */}
              <div className="p-4 rounded-2xl surface-card border border-theme">
                <span className="text-[10px] uppercase font-bold ink-secondary tracking-wider block">PIN Serviceability</span>
                <span className="text-2xl font-mono font-bold ink-success mt-1 block">
                  {dispatchKpis.pinCoverageRate}%
                </span>
                <div className="text-[11px] ink-secondary mt-0.5 flex items-center justify-between">
                  <span>{dispatchKpis.totalActiveCount} Destination PINs</span>
                  <span className="ink-accent font-medium">Verified Reach</span>
                </div>
              </div>
            </div>

            {/* Interactive SVG Donut & Studio Logistics Governance Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Donut Visual Box */}
              <div className="p-5 rounded-2xl surface-card border border-theme space-y-4">
                <div className="flex items-center justify-between border-b border-theme pb-3">
                  <div>
                    <h3 className="text-xs uppercase font-bold ink-accent tracking-wider">
                      {dispatchDonutData.title}
                    </h3>
                    <p className="text-[11px] ink-secondary mt-0.5">
                      {dispatchDonutView === "STATUS"
                        ? "Interactive breakdown by consignment stage"
                        : "Dynamic allocation across shipping partners without vendor lock-in"}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 surface-inset p-1 rounded-xl border border-theme">
                    <button
                      type="button"
                      onClick={() => {
                        setDispatchDonutView("STATUS");
                        setHoveredDispatchSlice(null);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold transition-colors ${
                        dispatchDonutView === "STATUS"
                          ? "btn-raised-primary shadow-xs"
                          : "ink-secondary hover:opacity-90"
                      }`}
                    >
                      Pipeline ({dispatchDonutData.totalCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDispatchDonutView("CARRIER");
                        setHoveredDispatchSlice(null);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold transition-colors ${
                        dispatchDonutView === "CARRIER"
                          ? "btn-raised-primary shadow-xs"
                          : "ink-secondary hover:opacity-90"
                      }`}
                    >
                      Carriers ({dispatchDonutData.totalCount})
                    </button>
                  </div>
                </div>

                {/* Clear Filter Label Banner */}
                {(dispatchStatusFilter !== "ALL" || dispatchCarrierFilter !== "ALL") && (
                  <div className="flex items-center justify-between px-3.5 py-2 rounded-xl badge-warning border border-theme-strong text-xs ink-warning">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold flex items-center gap-1.5">
                        <span>🔍</span>
                        <span>Filtered By:</span>
                      </span>
                      {dispatchStatusFilter !== "ALL" && (
                        <span className="px-2 py-0.5 rounded-md surface-card font-mono text-[11px] font-bold border border-theme-strong ink-warning">
                          Status: {dispatchStatusFilter}
                        </span>
                      )}
                      {dispatchCarrierFilter !== "ALL" && (
                        <span className="px-2 py-0.5 rounded-md surface-card text-[11px] font-bold border border-theme-strong ink-warning">
                          Carrier: {dispatchCarrierFilter}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setDispatchStatusFilter("ALL");
                        setDispatchCarrierFilter("ALL");
                      }}
                      className="btn-raised btn-raised-sand px-2.5 py-1 text-[11px] font-semibold cursor-pointer flex items-center gap-1"
                      title="Clear active dispatch filters"
                    >
                      <span>✕</span>
                      <span>Clear Filter</span>
                    </button>
                  </div>
                )}

                <div className="flex flex-col sm:flex-row items-center justify-around gap-6 py-2">
                  {/* SVG Donut Visual */}
                  <div className="relative w-44 h-44 shrink-0 flex items-center justify-center">
                    {(() => {
                      const r = 38;
                      const c = 2 * Math.PI * r;
                      let accumulatedPct = 0;
                      return (
                        <svg className="w-full h-full -rotate-90 transform" viewBox="0 0 100 100">
                          <circle
                            cx="50"
                            cy="50"
                            r={r}
                            fill="transparent"
                            stroke={palette.track}
                            strokeWidth="13"
                          />
                          {dispatchDonutData.slices.map((slice) => {
                            const strokeLength = (slice.pct / 100) * c;
                            const strokeGap = c - strokeLength;
                            const currentOffset = (accumulatedPct / 100) * c;
                            accumulatedPct += slice.pct;
                            const isHovered = hoveredDispatchSlice === slice.id;

                            return (
                              <circle
                                key={slice.id}
                                cx="50"
                                cy="50"
                                r={r}
                                fill="transparent"
                                stroke={slice.color}
                                strokeWidth={isHovered ? 17 : 13}
                                strokeDasharray={`${strokeLength} ${strokeGap}`}
                                strokeDashoffset={-currentOffset}
                                onMouseEnter={() => setHoveredDispatchSlice(slice.id)}
                                onMouseLeave={() => setHoveredDispatchSlice(null)}
                                onClick={() => {
                                  if (slice.filterKey && slice.filterKey !== "ALL") {
                                    setDispatchStatusFilter(slice.filterKey);
                                  } else if ('carrierName' in slice && slice.carrierName) {
                                    setDispatchCarrierFilter(
                                      slice.carrierName === "Pending Carrier Allocation" ? "UNASSIGNED" : slice.carrierName
                                    );
                                  }
                                }}
                                className="transition-all duration-300 cursor-pointer"
                                style={{
                                  opacity: hoveredDispatchSlice && !isHovered ? 0.45 : 1,
                                }}
                              >
                                <title>{`${slice.label}: ${slice.count} (${slice.pct}%) - Click to filter`}</title>
                              </circle>
                            );
                          })}
                        </svg>
                      );
                    })()}

                    {/* Donut Center Hub Info */}
                    <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none select-none text-center px-4">
                      <span className="text-2xl font-mono font-bold ink-primary tracking-tight">
                        {hoveredDispatchSlice
                          ? dispatchDonutData.slices.find((s) => s.id === hoveredDispatchSlice)?.count
                          : dispatchDonutData.centerNumber}
                      </span>
                      <span className="text-[9px] uppercase font-bold ink-accent tracking-wider max-w-[85px] leading-tight mt-0.5 line-clamp-2">
                        {hoveredDispatchSlice
                          ? dispatchDonutData.slices.find((s) => s.id === hoveredDispatchSlice)?.label
                          : dispatchDonutData.centerLabel}
                      </span>
                    </div>
                  </div>

                  {/* Dynamic Legend List */}
                  <div className="flex-1 w-full space-y-1.5 max-h-48 overflow-y-auto pr-1">
                    {dispatchDonutData.slices.map((slice) => {
                      const isHovered = hoveredDispatchSlice === slice.id;
                      return (
                        <div
                          key={slice.id}
                          onMouseEnter={() => setHoveredDispatchSlice(slice.id)}
                          onMouseLeave={() => setHoveredDispatchSlice(null)}
                          onClick={() => {
                            if (slice.filterKey && slice.filterKey !== "ALL") {
                              setDispatchStatusFilter(slice.filterKey);
                            } else if ('carrierName' in slice && slice.carrierName) {
                              setDispatchCarrierFilter(
                                slice.carrierName === "Pending Carrier Allocation" ? "UNASSIGNED" : slice.carrierName
                              );
                            }
                          }}
                          className={`flex items-center justify-between p-1.5 rounded-lg text-xs cursor-pointer transition-all ${
                            isHovered ? "surface-sub ink-primary" : "hover:surface-sub ink-secondary"
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="h-2.5 w-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: slice.color }}
                            />
                            <span className="truncate text-[11px]">{slice.label}</span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0 font-mono text-[11px]">
                            <span className="font-semibold ink-primary">{slice.count}</span>
                            <span className="ink-muted text-[10px]">({slice.pct}%)</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Tavistra Studio Freight Governance Protocol Card */}
              <div className="p-5 rounded-2xl surface-card border border-theme space-y-3.5 flex flex-col justify-between">
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full badge-success animate-pulse" />
                    <h3 className="text-xs uppercase font-bold ink-accent tracking-wider">
                      Studio Freight Governance Protocol (TAV-04)
                    </h3>
                  </div>
                  <p className="text-xs ink-secondary">
                    Studio logistics operate under strict commercial integrity guidelines protecting bespoke solid-brass hardware during freight transit.
                  </p>
                </div>

                <div className="space-y-2.5 text-xs ink-secondary">
                  <div className="p-2.5 rounded-xl surface-inset border border-theme flex items-start gap-2.5">
                    <span className="ink-success font-bold shrink-0">✓</span>
                    <div>
                      <strong className="ink-primary block font-medium">Non-Locked Logistics Partner Policy:</strong>
                      <span>
                        Tavistra does not bind shipments to exclusive carrier agreements. Transporters are dynamically chosen based on piece weight, volumetric crating bulk, and regional PIN speed.
                      </span>
                    </div>
                  </div>

                  <div className="p-2.5 rounded-xl surface-inset border border-theme flex items-start gap-2.5">
                    <span className="ink-warning font-bold shrink-0">⚠</span>
                    <div>
                      <strong className="ink-primary block font-medium">Mandatory 100% Pre-Dispatch Payment Gate:</strong>
                      <span>
                        Consignments with outstanding 75% balance payments are hard-locked from carrier booking. Handover is authorized only upon full settlement in the studio treasury.
                      </span>
                    </div>
                  </div>

                  <div className="p-2.5 rounded-xl surface-inset border border-theme flex items-start gap-2.5">
                    <span className="ink-info font-bold shrink-0">↗</span>
                    <div>
                      <strong className="ink-primary block font-medium">Real-Time Client Transparency:</strong>
                      <span>
                        Air Waybill and transporter assignments synchronize instantly with the patron&apos;s live tracking dashboard at <code className="ink-accent">/track</code>.
                      </span>
                    </div>
                  </div>
                </div>

                <div className="pt-1 flex items-center justify-between text-[11px] ink-muted border-t border-theme">
                  <span>Active Carrier Count: {dispatchKpis.activeCarriers.length}</span>
                  <span>Treasury Lock: Strict 100% Cumulative Settlement</span>
                </div>
              </div>
            </div>

            {/* Filter and Search Action Controls */}
            <div className="space-y-3">
              <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
                {/* Search Bar */}
                <div className="relative flex-1">
                  <input
                  aria-label="Search by Order #, AWB #, Patron, City, PIN, or Transporter..."
                  name="tav_search_by_order_awb_patron_c_5"
                  id="tav-search-by-order-awb-patron-c-5"
                    type="text"
                    placeholder="Search by Order #, AWB #, Patron, City, PIN, or Transporter..."
                    value={dispatchSearchQuery}
                    onChange={(e) => setDispatchSearchQuery(e.target.value)}
                    className="input-theme w-full rounded-xl border pl-9 pr-8 py-2 text-xs"
                  />
                  <svg
                    className="w-4 h-4 ink-muted absolute left-3 top-2.5"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                  </svg>
                  {dispatchSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setDispatchSearchQuery("")}
                      className="absolute right-2.5 top-2.5 ink-muted hover:opacity-90 text-xs"
                    >
                      ✕
                    </button>
                  )}
                </div>

                {/* Carrier Filter Select (Dynamic list without vendor lock-in) */}
                <div className="flex items-center gap-2">
                  <select
                  aria-label="dispatchCarrierFilter"
                  name="tav_dispatchcarrierfilter_6"
                  id="tav-dispatchcarrierfilter-6"
                    value={dispatchCarrierFilter}
                    onChange={(e) => setDispatchCarrierFilter(e.target.value)}
                    className="input-theme rounded-xl border px-3 py-2 text-xs"
                  >
                    <option value="ALL">All Carriers (Non-Locked)</option>
                    <option value="UNASSIGNED">Pending Carrier Allocation</option>
                    {allKnownCarriers.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Status Filter Pills */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-theme pb-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { id: "ALL" as const, label: `All Consignments (${dispatchKpis.totalActiveCount})` },
                    { id: "READY_AWB" as const, label: `Ready for AWB (${dispatchKpis.readyAwbCount})` },
                    { id: "TRANSIT" as const, label: `In Transit (${dispatchKpis.inTransitCount})` },
                    { id: "BLOCKED" as const, label: `Payment Blocked (${dispatchKpis.paymentBlockedCount})` },
                    { id: "DELIVERED" as const, label: `Delivered (${dispatchKpis.deliveredCount})` },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setDispatchStatusFilter(tab.id)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                        dispatchStatusFilter === tab.id
                          ? "btn-raised-primary shadow-xs"
                          : "surface-card ink-secondary hover:opacity-90 hover:surface-sub border border-theme"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-3">
                  <div className="text-xs ink-secondary">
                    Showing <strong className="ink-primary">{filteredDispatchOrders.length}</strong> of {dispatchKpis.totalActiveCount} active consignments
                  </div>
                  <div className="flex items-center rounded-lg surface-inset p-0.5 border border-theme text-[11px]">
                    <button
                      type="button"
                      onClick={() => setDispatchPipelineView("READY_ONLY")}
                      className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                        dispatchPipelineView === "READY_ONLY"
                          ? "btn-raised-primary shadow-xs"
                          : "ink-secondary hover:opacity-90"
                      }`}
                      title="Only show consignments with 100% verified settlement ready for courier dispatch"
                    >
                      ● Ready for Dispatch ({orders.filter((o) => o.status !== "CANCELLED" && o.status !== "REFUNDED" && o.balanceDueRupees <= 0).length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setDispatchPipelineView("FULL_PIPELINE")}
                      className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                        dispatchPipelineView === "FULL_PIPELINE"
                          ? "btn-raised-primary shadow-xs"
                          : "ink-secondary hover:opacity-90"
                      }`}
                      title="Show all active consignments including payment locked"
                    >
                      ○ Full Pipeline ({orders.filter((o) => o.status !== "CANCELLED" && o.status !== "REFUNDED").length})
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Consignments List */}
            <div className="space-y-4">
              {filteredDispatchOrders.length === 0 ? (
                <div className="p-12 text-center text-xs ink-secondary surface-card rounded-2xl border border-theme space-y-3">
                  <svg className="w-8 h-8 ink-muted mx-auto" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4" />
                  </svg>
                  <p className="font-semibold ink-primary">No consignments match the selected search or filter criteria.</p>
                  <button
                    type="button"
                    onClick={() => {
                      setDispatchStatusFilter("ALL");
                      setDispatchCarrierFilter("ALL");
                      setDispatchSearchQuery("");
                    }}
                    className="px-3 py-1.5 rounded-xl surface-sub ink-accent surface-row-hover text-xs font-semibold border border-theme"
                  >
                    Reset All Filters
                  </button>
                </div>
              ) : (
                filteredDispatchOrders.map((order) => {
                  const isDelivered = order.status === "DELIVERED";
                  const isTransit = order.status === "DISPATCHED";
                  const isPaymentLocked = order.balanceDueRupees > 0;
                  const isServiceable = pincodes.some((p) => p.pincode === order.pincode && p.isServiceable);

                  return (
                    <div
                      key={order.id}
                      className="p-5 rounded-2xl surface-card border border-theme hover:border-theme transition-all space-y-4"
                    >
                      {/* Top Header Row */}
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-theme pb-3">
                        <div className="flex items-center gap-2.5 flex-wrap">
                          <span className="font-mono font-bold ink-primary text-sm tracking-wide">
                            {order.orderNumber}
                          </span>
                          <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                            order.mode === "MADE_TO_ORDER"
                              ? "badge-warning"
                              : "badge-info"
                          }`}>
                            {order.mode === "MADE_TO_ORDER" ? "Made to Order" : "Ready Stock"}
                          </span>
                          <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold ${
                            isDelivered
                              ? "badge-info"
                              : isTransit
                              ? "badge-success"
                              : isPaymentLocked
                              ? "badge-warning"
                              : "badge-info"
                          }`}>
                            {isDelivered
                              ? "Delivered"
                              : isTransit
                              ? "In Transit · AWB Active"
                              : isPaymentLocked
                              ? "Dispatch Blocked · 75% Due"
                              : "Ready for AWB Booking"}
                          </span>
                        </div>

                        <div className="flex items-center gap-4 text-xs">
                          <div className="text-right">
                            <span className="ink-secondary text-[10px] block uppercase font-medium">Consignment Value</span>
                            <span className="font-mono font-bold ink-primary text-sm">
                              {formatPrice(order.totalAmountRupees)}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Middle Details Grid */}
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                        {/* Column 1: Patron & Destination */}
                        <div className="space-y-1 surface-inset p-3 rounded-xl border border-theme">
                          <span className="text-[10px] uppercase font-bold ink-muted block">Patron & Destination</span>
                          <p className="font-semibold ink-primary">{order.customerName}</p>
                          <p className="ink-secondary">{order.phone} {order.email ? `· ${order.email}` : ""}</p>
                          <p className="ink-secondary mt-1">
                            {order.address ? `${order.address}, ` : ""}
                            {order.city}, {order.state} — <strong className="font-mono ink-primary">{order.pincode}</strong>
                          </p>
                          <div className="pt-1 flex items-center gap-1.5 text-[10px]">
                            {isServiceable ? (
                              <span className="ink-success font-medium">✓ Pincode Serviceable</span>
                            ) : (
                              <span className="ink-accent font-medium">✓ Standard Transit Feasible</span>
                            )}
                          </div>
                        </div>

                        {/* Column 2: Carrier Partner & AWB Tracking */}
                        <div className="space-y-1 surface-inset p-3 rounded-xl border border-theme">
                          <span className="text-[10px] uppercase font-bold ink-muted block">Carrier & Tracking</span>
                          <div className="ink-secondary">
                            Carrier:{" "}
                            <strong className="ink-primary">
                              {order.carrierName && order.carrierName !== "To be assigned prior to dispatch"
                                ? order.carrierName
                                : "Pending Carrier Allocation"}
                            </strong>
                          </div>
                          <div className="ink-secondary">
                            AWB Consignment:{" "}
                            <strong className="font-mono ink-accent">
                              {order.awbNumber || "Pending Assignment"}
                            </strong>
                          </div>
                          <p className="text-[11px] ink-muted mt-1">
                            {order.mode === "MADE_TO_ORDER"
                              ? "Crating: Solid brass architectural casing"
                              : "Crating: Ready-stock signature packaging"}
                          </p>
                        </div>

                        {/* Column 3: Payment Settlement Status */}
                        <div className="space-y-1 surface-inset p-3 rounded-xl border border-theme">
                          <span className="text-[10px] uppercase font-bold ink-muted block">Payment Settlement Gate</span>
                          <div className="flex items-center justify-between ink-secondary">
                            <span>Advance Paid:</span>
                            <span className="font-mono ink-primary">{formatPrice(order.amountPaidRupees)}</span>
                          </div>
                          <div className="flex items-center justify-between ink-secondary">
                            <span>Balance Due (75%):</span>
                            <span className={`font-mono font-bold ${order.balanceDueRupees > 0 ? "ink-warning" : "ink-success"}`}>
                              {order.balanceDueRupees > 0 ? formatPrice(order.balanceDueRupees) : "✓ 100% Settled"}
                            </span>
                          </div>
                          <div className="pt-1 text-[10px]">
                            {order.balanceDueRupees > 0 ? (
                              <span className="ink-warning font-medium">⚠ Dispatch locked until balance received</span>
                            ) : (
                              <span className="ink-success font-medium">✓ Authorized for courier crating & release</span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Bottom Action Bar */}
                      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pt-1">
                        {/* In-Place Consignment Dossier Inspection & Live Tracking */}
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => setSelectedOrder(order)}
                            className="px-3.5 py-2 rounded-xl surface-sub text-xs font-semibold ink-primary surface-row-hover border border-theme transition-colors flex items-center gap-1.5"
                          >
                            <span>Inspect Consignment ↗</span>
                          </button>

                          {order.awbNumber && (
                            <a
                              href={getStorefrontUrl(`/track?orderId=${encodeURIComponent(order.orderNumber)}`)}
                              target="_blank"
                              rel="noreferrer"
                              className="px-3 py-2 rounded-xl surface-card hover:surface-sub text-xs font-semibold ink-accent border border-theme transition-colors flex items-center gap-1.5"
                            >
                              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                              </svg>
                              <span>Preview /track</span>
                            </a>
                          )}
                        </div>

                        {/* Dispatch Lockout or Carrier/AWB Controls */}
                        {isPaymentLocked ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <div className="px-3.5 py-2 rounded-xl bg-amber-950/40 border border-amber-800/60 text-xs ink-warning flex items-center gap-2 font-medium">
                              <svg className="w-4 h-4 ink-warning shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                              </svg>
                              <span>
                                Dispatch Blocked — 100% Payment Required ({formatPrice(order.balanceDueRupees)} due)
                              </span>
                            </div>
                            <button
                              type="button"
                              disabled
                              className="btn-raised btn-raised-neutral px-3.5 py-2 rounded-xl text-xs font-semibold border cursor-not-allowed"
                            >
                              Packed & Dispatched (Locked)
                            </button>
                            <button
                              type="button"
                              onClick={() => handleCopyBalanceLink(order)}
                              className="px-3.5 py-2 rounded-xl surface-sub text-xs font-semibold ink-accent surface-row-hover border border-theme transition-colors"
                            >
                              {copiedLinkOrderId === order.id ? "✓ Copied Balance Link" : "Copy Balance Link"}
                            </button>
                          </div>
                        ) : editingAwbId === order.id ? (
                          <div className="flex flex-col sm:flex-row items-center gap-2 surface-inset p-2 rounded-xl border border-theme">
                            <input
                  aria-label="Carrier / Transporter name..."
                  name="tav_carrier_transporter_name_7"
                  id="tav-carrier-transporter-name-7"
                              list="carrier-suggestions"
                              type="text"
                              placeholder="Carrier / Transporter name..."
                              value={carrierInput}
                              onChange={(e) => setCarrierInput(e.target.value)}
                              className="input-theme rounded-xl border px-3 py-2 text-xs w-full sm:w-56"
                            />
                            <input
                  aria-label="AWB / Consignment Tracking #"
                  name="tav_awb_consignment_tracking_8"
                  id="tav-awb-consignment-tracking-8"
                              type="text"
                              placeholder="AWB / Consignment Tracking #"
                              value={awbInput}
                              onChange={(e) => setAwbInput(e.target.value)}
                              className="input-theme rounded-xl border px-3 py-2 text-xs font-mono w-full sm:w-48"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const sanitizedNum = order.orderNumber.replace(/[^0-9]/g, "") || "PKG";
                                setAwbInput(`AWB-${sanitizedNum}-${Math.floor(1000 + Math.random() * 9000)}`);
                              }}
                              className="px-2.5 py-2 rounded-xl surface-sub surface-row-hover text-[11px] ink-accent border border-theme whitespace-nowrap transition-colors"
                              title="Auto-fill sample Air Waybill number for staging verification"
                            >
                              ⚡ Quick AWB
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSaveAwb(order.id)}
                              className="px-4 py-2 rounded-xl btn-raised btn-raised-emerald font-semibold text-xs transition-colors whitespace-nowrap"
                            >
                              Confirm Packed & Dispatched
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingAwbId(null)}
                              className="px-3 py-2 rounded-xl border border-theme text-xs ink-secondary hover:opacity-90 transition-colors"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-2">
                            {order.status !== "AWAITING_DISPATCH" && order.status !== "DISPATCHED" && order.status !== "DELIVERED" && (
                              <button
                                type="button"
                                onClick={() => handleAuthorizeForDispatch(order)}
                                className="px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-600 ink-primary font-semibold text-xs transition-colors shadow-xs"
                                title="Explicitly authorize piece for crating & courier handover"
                              >
                                ✓ Authorize Crating
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setDeliverySlipOrder(order)}
                              className="btn-raised btn-raised-neutral px-3 py-2 text-xs"
                              title="Open Printable Delivery & Crating Slip"
                            >
                              Print Slip 📄
                            </button>
                            {order.status !== "DELIVERED" && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingAwbId(order.id);
                                  setCarrierInput(
                                    order.carrierName && order.carrierName !== "To be assigned prior to dispatch"
                                      ? order.carrierName
                                      : ""
                                  );
                                  setAwbInput(order.awbNumber || "");
                                }}
                                className="px-4 py-2 rounded-xl surface-sub text-xs font-semibold ink-primary surface-row-hover border border-theme transition-colors"
                              >
                                {order.awbNumber ? "Edit Carrier & AWB" : "+ Assign Carrier & Packed & Dispatched"}
                              </button>
                            )}
                            {order.status === "DISPATCHED" && (
                              <button
                                type="button"
                                onClick={() => handleMarkDelivered(order.id)}
                                className="px-4 py-2 rounded-xl bg-emerald-950/60 border border-emerald-700/70 text-xs font-semibold ink-success hover:bg-emerald-900/60 transition-colors"
                              >
                                ✓ Mark Delivered
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* TAB 5: SUPPORT TICKETS & CLIENT CONCIERGE DESK */}
        {/* TAB: INVENTORY & STOCK LEDGER */}
        {activeTab === "CATALOGUE_INVENTORY" && catalogueSubTab === "INVENTORY" && canViewInventory && (
          <div className="space-y-6">
            {actionFeedback && (
              <div
                className={`p-3.5 rounded-xl border text-xs flex items-center justify-between ${
                  actionFeedback.type === "error"
                    ? "bg-red-950/50 border-red-800/70 ink-danger"
                    : "bg-emerald-950/50 border-emerald-800/70 ink-success"
                }`}
              >
                <span>{actionFeedback.text}</span>
                <button
                type="button"
                  onClick={() => setActionFeedback(null)}
                  className="text-[11px] opacity-75 hover:opacity-100 ml-4"
                >
                  ✕
                </button>
              </div>
            )}

            {/* Header & Sub-Tab Navigation */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-theme pb-4 gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-semibold ink-primary">Finished Inventory &amp; Studio Warehouse Ledger</h2>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold surface-sub ink-accent border border-theme">
                    TAV-05 Concurrency Ledger
                  </span>
                </div>
                <p className="text-xs ink-secondary mt-0.5">
                  Physical on-hand luxury stock, active order commitments, available-to-sell (ATS) balances, and chronological stock movements.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs ink-secondary">
                  Showing <strong className="ink-primary">{filteredInventory.length}</strong> of {inventory.length} SKUs
                </span>
              </div>
            </div>

                {/* 4 Top KPI Pulse Cards */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <div className="p-4 rounded-2xl surface-card border border-theme">
                    <span className="text-[10px] uppercase font-bold ink-secondary tracking-wider block">Physical On-Hand</span>
                    <span className="text-2xl font-mono font-bold ink-primary mt-1 block">
                      {inventoryKpis.totalUnits} Units
                    </span>
                    <div className="text-[11px] ink-secondary mt-0.5 flex items-center justify-between">
                      <span>Valuation: {formatPrice(inventoryKpis.totalValuation)}</span>
                      <span className="ink-accent font-medium">{inventoryKpis.skuCount} SKUs</span>
                    </div>
                  </div>

                  <div className="p-4 rounded-2xl surface-card border border-theme">
                    <span className="text-[10px] uppercase font-bold ink-secondary tracking-wider block">Committed / Reserved</span>
                    <span className="text-2xl font-mono font-bold ink-warning mt-1 block">
                      {inventoryKpis.totalReserved} Units
                    </span>
                    <div className="text-[11px] ink-secondary mt-0.5 flex items-center justify-between">
                      <span>Active customer orders</span>
                      <span className="ink-warning font-medium">Locked</span>
                    </div>
                  </div>

                  <div className="p-4 rounded-2xl surface-card border border-theme">
                    <span className="text-[10px] uppercase font-bold ink-secondary tracking-wider block">Available to Sell (ATS)</span>
                    <span className="text-2xl font-mono font-bold ink-success mt-1 block">
                      {inventoryKpis.totalAvailable} Units
                    </span>
                    <div className="text-[11px] ink-secondary mt-0.5 flex items-center justify-between">
                      <span>Ready for dispatch</span>
                      <span className="ink-success font-medium">In Stock</span>
                    </div>
                  </div>

                  <div className="p-4 rounded-2xl surface-card border border-theme">
                    <span className="text-[10px] uppercase font-bold ink-secondary tracking-wider block">Stock Health Alerts</span>
                    <span className={`text-2xl font-mono font-bold mt-1 block ${
                      inventoryKpis.lowStockCount > 0 ? "ink-warning" : "ink-success"
                    }`}>
                      {inventoryKpis.lowStockCount} Low · {inventoryKpis.outOfStockCount} Depleted
                    </span>
                    <div className="text-[11px] ink-secondary mt-0.5 flex items-center justify-between">
                      <span>Threshold dynamic</span>
                      <span className="ink-accent font-medium">Auto-Flagged</span>
                    </div>
                  </div>
                </div>

                {/* Dual-View SVG Donut: Stock Health vs Curated Category */}
                <div className="p-5 rounded-2xl surface-card border border-theme space-y-4 shadow-xs">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-theme pb-3">
                    <div>
                      <h3 className="text-xs uppercase font-bold ink-accent tracking-wider">
                        Inventory Volume Distribution
                      </h3>
                      <p className="text-[11px] ink-secondary">
                        Physical warehouse allocations by {inventoryDonutView === "STATUS" ? "Stock Health" : "Product Category"} ({inventoryDonutMetric === "SKUS" ? "SKU Count" : "Physical Units"})
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {/* Metric Mode Toggle */}
                      <div className="flex items-center gap-1 surface-sub p-1 rounded-xl border border-theme">
                        <button
                          type="button"
                          onClick={() => setInventoryDonutMetric("SKUS")}
                          className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all ${
                            inventoryDonutMetric === "SKUS"
                              ? "badge-warm  ink-primary  shadow-xs"
                              : "ink-secondary hover:opacity-90 "
                          }`}
                        >
                          By SKUs
                        </button>
                        <button
                          type="button"
                          onClick={() => setInventoryDonutMetric("UNITS")}
                          className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all ${
                            inventoryDonutMetric === "UNITS"
                              ? "badge-warm  ink-primary  shadow-xs"
                              : "ink-secondary hover:opacity-90 "
                          }`}
                        >
                          By Units
                        </button>
                      </div>

                      {/* Category / Status View Toggle */}
                      <div className="flex items-center gap-1 surface-sub p-1 rounded-xl border border-theme">
                        <button
                          type="button"
                          onClick={() => setInventoryDonutView("STATUS")}
                          className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all ${
                            inventoryDonutView === "STATUS"
                              ? "badge-warm  ink-primary  shadow-xs"
                              : "ink-secondary hover:opacity-90 "
                          }`}
                        >
                          Allocation Status
                        </button>
                        <button
                          type="button"
                          onClick={() => setInventoryDonutView("CATEGORY")}
                          className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all ${
                            inventoryDonutView === "CATEGORY"
                              ? "badge-warm  ink-primary  shadow-xs"
                              : "ink-secondary hover:opacity-90 "
                          }`}
                        >
                          Curated Category
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Clear Filter Label Banner */}
                  {(inventoryStockFilter !== "ALL" || inventoryCategoryFilter !== "ALL") && (
                    <div className="flex items-center justify-between px-3.5 py-2 rounded-xl badge-warning border border-theme-strong text-xs ink-warning">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold flex items-center gap-1.5">
                          <span>🔍</span>
                          <span>Filtered By:</span>
                        </span>
                        {inventoryStockFilter !== "ALL" && (
                          <span className="px-2 py-0.5 rounded-md surface-card font-mono text-[11px] font-bold border border-theme-strong ink-warning">
                            Health: {inventoryStockFilter === "HEALTHY" ? "Healthy Stock" : inventoryStockFilter === "LOW_STOCK" ? "Low Stock (≤ Threshold)" : "Depleted / Out of Stock"}
                          </span>
                        )}
                        {inventoryCategoryFilter !== "ALL" && (
                          <span className="px-2 py-0.5 rounded-md surface-card text-[11px] font-bold border border-theme-strong ink-warning">
                            Category: {inventoryCategoryFilter}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setInventoryStockFilter("ALL");
                          setInventoryCategoryFilter("ALL");
                        }}
                        className="btn-raised btn-raised-sand px-2.5 py-1 text-[11px] font-semibold cursor-pointer flex items-center gap-1"
                        title="Clear all active chart filters"
                      >
                        <span>✕</span>
                        <span>Clear Filter</span>
                      </button>
                    </div>
                  )}

                  <div className="flex flex-col md:flex-row items-center justify-around gap-6 pt-2">
                    {/* SVG Donut */}
                    <div className="relative w-44 h-44 shrink-0">
                      <svg viewBox="0 0 100 100" className="w-full h-full -rotate-90">
                        {/* Background track circle */}
                        <circle cx="50" cy="50" r="38" fill="transparent" stroke={palette.track} strokeWidth="16" />
                        {(() => {
                          const { total, slices } = inventoryDonutData;
                          if (total === 0) return null;
                          let cumulativePercent = 0;
                          return slices.map((slice, idx) => {
                            const strokeDasharray = `${slice.percent * 2.38761} 238.761`;
                            const strokeDashoffset = -cumulativePercent * 2.38761;
                            cumulativePercent += slice.percent;
                            return (
                              <circle
                                key={idx}
                                cx="50"
                                cy="50"
                                r="38"
                                fill="transparent"
                                stroke={slice.color}
                                strokeWidth="16"
                                strokeDasharray={strokeDasharray}
                                strokeDashoffset={strokeDashoffset}
                                className="transition-all duration-300 hover:opacity-85 cursor-pointer"
                                onClick={() => {
                                  if (inventoryDonutView === "STATUS") {
                                    const val = (slice as any).filterValue;
                                    setInventoryStockFilter((prev) => (prev === val ? "ALL" : val));
                                  } else {
                                    const val = (slice as any).filterValue;
                                    setInventoryCategoryFilter((prev) => (prev === val ? "ALL" : val));
                                  }
                                }}
                                onMouseEnter={() => setHoveredInventorySlice(slice.label)}
                                onMouseLeave={() => setHoveredInventorySlice(null)}
                              />
                            );
                          });
                        })()}
                      </svg>
                      <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                        <span className="text-[10px] ink-secondary uppercase font-bold tracking-wider text-center px-2 truncate max-w-[140px]">
                          {hoveredInventorySlice || (inventoryDonutMetric === "SKUS" ? "Total SKUs" : "Total Stock")}
                        </span>
                        <span className="text-2xl font-mono font-bold ink-primary">
                          {hoveredInventorySlice
                            ? inventoryDonutData.slices.find((s) => s.label === hoveredInventorySlice)?.count ?? inventoryDonutData.total
                            : inventoryDonutData.total}
                        </span>
                        <span className="text-[10px] ink-accent font-semibold">
                          {inventoryDonutData.metricLabel}
                        </span>
                      </div>
                    </div>

                    {/* Interactive Legend with click-to-filter */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full max-w-md text-xs">
                      {inventoryDonutData.slices.map((slice, idx) => {
                        const isFilterActive =
                          inventoryDonutView === "STATUS"
                            ? inventoryStockFilter === (slice as any).filterValue
                            : inventoryCategoryFilter === (slice as any).filterValue;

                        return (
                          <div
                            key={idx}
                            onClick={() => {
                              if (inventoryDonutView === "STATUS") {
                                const val = (slice as any).filterValue;
                                setInventoryStockFilter((prev) => (prev === val ? "ALL" : val));
                              } else {
                                const val = (slice as any).filterValue;
                                setInventoryCategoryFilter((prev) => (prev === val ? "ALL" : val));
                              }
                            }}
                            onMouseEnter={() => setHoveredInventorySlice(slice.label)}
                            onMouseLeave={() => setHoveredInventorySlice(null)}
                            className={`p-3 rounded-xl border transition-all cursor-pointer ${
                              isFilterActive
                                ? "surface-sub border-theme-strong  ring-1 ring-1 ring-current/25 "
                                : hoveredInventorySlice === slice.label
                                ? "surface-sub  border-theme "
                                : "surface-card border-theme hover:border-theme-strong "
                            }`}
                          >
                            <div className="flex items-center justify-between mb-1">
                              <span className="flex items-center gap-1.5 font-semibold ink-primary truncate">
                                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: slice.color }} />
                                <span className="truncate">{slice.label}</span>
                              </span>
                              <span className="font-mono ink-primary font-bold ml-2 shrink-0">{slice.count}</span>
                            </div>
                            <div className="flex items-center justify-between text-[11px] ink-secondary">
                              <span>{slice.percent.toFixed(1)}% of total</span>
                              {(slice as any).subLabel && (
                                <span className="text-[10px] ink-secondary font-mono">{(slice as any).subLabel}</span>
                              )}
                              <span className="text-[10px] ink-accent font-medium">
                                {isFilterActive ? "Active Filter ✓" : "Click to filter"}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Filter & Search Toolbar */}
                <div className="p-4 rounded-2xl surface-card border border-theme space-y-3 shadow-xs">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <label htmlFor="tav-search-product-sku-finish-ba-9" className="text-[11px] font-semibold ink-secondary block mb-1">Search Inventory</label>
                      <input
                  aria-label="Search product, SKU, finish, bay..."
                  name="tav_search_product_sku_finish_ba_9"
                  id="tav-search-product-sku-finish-ba-9"
                        type="text"
                        placeholder="Search product, SKU, finish, bay..."
                        value={inventorySearch}
                        onChange={(e) => setInventorySearch(e.target.value)}
                        className="input-theme w-full rounded-xl border px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label htmlFor="tav-inventorycategoryfilter-10" className="text-[11px] font-semibold ink-secondary block mb-1">Category Filter</label>
                      <select
                  aria-label="inventoryCategoryFilter"
                  name="tav_inventorycategoryfilter_10"
                  id="tav-inventorycategoryfilter-10"
                        value={inventoryCategoryFilter}
                        onChange={(e) => setInventoryCategoryFilter(e.target.value)}
                        className="input-theme w-full rounded-xl border px-3 py-2 text-xs"
                      >
                        <option value="ALL">All Categories</option>
                        {Array.from(new Set(inventory.map((i) => i.category))).map((cat) => (
                          <option key={cat} value={cat}>{cat}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="tav-inventorystockfilter-11" className="text-[11px] font-semibold ink-secondary block mb-1">Stock Health Status</label>
                      <select
                  aria-label="inventoryStockFilter"
                  name="tav_inventorystockfilter_11"
                  id="tav-inventorystockfilter-11"
                        value={inventoryStockFilter}
                        onChange={(e) => setInventoryStockFilter(e.target.value as any)}
                        className="input-theme w-full rounded-xl border px-3 py-2 text-xs"
                      >
                        <option value="ALL">All Stock Levels</option>
                        <option value="LOW_STOCK">Low Stock Only (&le; Threshold)</option>
                        <option value="OUT_OF_STOCK">Depleted / Out of Stock</option>
                        <option value="HEALTHY">Healthy Stock Levels</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* Physical Stock Ledger Table */}
                <div className="rounded-2xl border border-theme surface-card overflow-hidden shadow-xs">
                  <div className="p-4 border-b border-theme flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h3 className="text-xs font-bold uppercase tracking-wider ink-primary">Physical SKU Master Ledger</h3>
                      <p className="text-[11px] ink-secondary">Real-time balance breakdown synchronized with PostgreSQL catalogue editions</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setIsManageBaysModalOpen(true)}
                        className="px-3 py-1.5 rounded-xl btn-raised btn-raised-neutral border text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-2xs"
                        title="Manage studio location bays and preset directory"
                      >
                        <span>🏷️</span>
                        <span>Manage Location Bays</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => exportAuditTrailCsv(null)}
                        className="px-3 py-1.5 rounded-xl btn-raised btn-raised-neutral border text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-2xs"
                        title="Export all chronological stock ledger movements across all SKUs as CSV"
                      >
                        <span>⬇</span>
                        <span>Download Audit Trail (CSV)</span>
                      </button>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-theme surface-inset text-[10px] font-bold uppercase tracking-wider ink-secondary">
                          <th className="py-3 px-3">Product &amp; Variant</th>
                          <th className="py-3 px-2.5">SKU / Finish</th>
                          <th className="py-3 px-2.5">Location Bay</th>
                          <th className="py-3 px-2.5 text-right">Price</th>
                          <th className="py-3 px-2 text-center">Hand</th>
                          <th className="py-3 px-2 text-center">Res</th>
                          <th className="py-3 px-2 text-center">ATS</th>
                          <th className="py-3 px-2.5">Health &amp; Limits</th>
                          <th className="py-3 px-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-theme">
                        {filteredInventory.length === 0 ? (
                          <tr>
                            <td colSpan={9} className="py-12 text-center text-xs ink-muted">
                              No inventory SKUs match the selected filters.
                            </td>
                          </tr>
                        ) : (
                          filteredInventory.map((item) => {
                            const isLowStock = item.availableStock <= item.lowStockThreshold && item.availableStock > 0;
                            const isDepleted = item.availableStock <= 0;
                            const isDraft = item.isDraft || !item.isPublished || !item.productIsPublished;

                            return (
                              <tr key={item.id} className="surface-row-hover transition-colors">
                                <td className="py-3 px-4">
                                  <div className="font-semibold ink-primary flex flex-wrap items-center gap-1.5">
                                    <span>{item.productName}</span>
                                    {isDraft && (
                                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold badge-warning whitespace-nowrap shadow-2xs">
                                        <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
                                        Draft Product · Do Not Refill
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[11px] ink-secondary flex items-center gap-2 mt-0.5">
                                    <span>{item.variantTitle}</span>
                                    {isDraft && (
                                      <span className="text-[10px] ink-warning font-mono font-medium">
                                        [Draft Edition]
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="py-3 px-4 font-mono text-xs">
                                  <div className="ink-accent font-bold">{item.sku}</div>
                                  <div className="text-[11px] font-sans ink-secondary">{item.finishName}</div>
                                </td>
                                <td className="py-3 px-4 text-[11px]">
                                  {item.warehouseLocation && item.warehouseLocation.trim() !== "" ? (
                                    <span
                                      className="inline-block font-mono text-xs ink-accent surface-sub px-2.5 py-1 rounded-md border border-theme font-medium leading-tight"
                                      title={`Location Bay: ${item.warehouseLocation}`}
                                    >
                                      {item.warehouseLocation}
                                    </span>
                                  ) : (
                                    <span className="font-mono text-[11px] ink-muted italic">
                                      Unassigned Bay
                                    </span>
                                  )}
                                </td>
                                <td className="py-3 px-4 text-right font-mono font-bold ink-primary">
                                  {formatPrice(item.priceRupees)}
                                </td>
                                <td className="py-3 px-4 text-center font-mono font-bold ink-primary text-sm">
                                  {item.onHandStock}
                                </td>
                                <td className="py-3 px-4 text-center font-mono ink-warning font-semibold">
                                  {item.reservedStock}
                                </td>
                                <td className="py-3 px-4 text-center font-mono font-bold text-sm">
                                  <span className={isDepleted ? "ink-danger" : isLowStock ? "ink-warning" : "ink-success"}>
                                    {item.availableStock}
                                  </span>
                                </td>
                                <td className="py-3 px-4">
                                  <div className="space-y-1.5">
                                    <span
                                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold border inline-block ${
                                        isDepleted
                                          ? "badge-danger"
                                          : isLowStock
                                          ? "badge-warning"
                                          : "badge-success"
                                      }`}
                                    >
                                      {isDepleted ? "DEPLETED" : isLowStock ? "LOW STOCK" : "HEALTHY"}
                                    </span>
                                    <div
                                      className="flex items-center text-[10px] font-mono ink-secondary surface-sub px-2 py-0.5 rounded border border-theme w-fit"
                                      title={`Guardrails: Min threshold alert at ${item.lowStockThreshold} units, Max bay capacity ${item.maxStockThreshold || 50} units`}
                                    >
                                      <span>Min: {item.lowStockThreshold} · Max: {item.maxStockThreshold || 50}</span>
                                    </div>
                                  </div>
                                </td>
                                <td className="py-3 px-4 text-right">
                                  <div className="flex flex-wrap items-center justify-end gap-1.5 min-w-[120px]">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setAdjustStockModalItem(item);
                                        setAdjustModalTab("QUANTITY");
                                        setLocationBayInput(item.warehouseLocation || "");
                                        setThresholdMinInput(item.lowStockThreshold ?? 2);
                                        setThresholdMaxInput(item.maxStockThreshold ?? 50);
                                        setAdjustStockForm({
                                          type: "RESTOCK",
                                          quantityDelta: 5,
                                          referenceId: "",
                                          notes: "",
                                        });
                                      }}
                                      className="px-2.5 py-1 rounded-lg btn-raised btn-raised-neutral border text-xs font-semibold transition-colors"
                                      title="Adjust physical stock quantity, location bay, or min/max guardrails"
                                    >
                                      Adjust ⚙
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setViewMovementsItem(item)}
                                      className="px-2.5 py-1 rounded-lg surface-sub surface-row-hover ink-accent border border-theme-strong text-xs font-semibold transition-colors"
                                      title="Inspect chronological stock movements"
                                    >
                                      History 📋
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
          </div>
        )}

        {activeTab === "CLIENT_CONCIERGE" && conciergeSubTab === "TICKETS" && (
          <div className="space-y-6">
            {/* Header & New Ticket Action */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-theme pb-4 gap-4">
              <div>
                <h2 className="text-base font-semibold ink-primary">Client Desk Support Tickets</h2>
                <p className="text-xs ink-secondary">
                  Two-way threaded client messaging, pre-production alteration requests during 7-day grace, and studio order coordination.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs ink-secondary">
                  Showing <strong className="ink-primary">{filteredTickets.length}</strong> of {tickets.length} tickets
                </span>
                <button
                  type="button"
                  onClick={() => setIsComposeTicketModalOpen(true)}
                  className="btn-raised btn-raised-primary px-3.5 py-1.5 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <span>+</span>
                  <span>Compose Client Message</span>
                </button>
              </div>
            </div>

            {/* 4 Top KPI Pulse Cards */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="p-4 rounded-2xl surface-card border border-theme">
                <span className="text-[10px] uppercase font-bold ink-secondary tracking-wider block">Total Active Tickets</span>
                <span className="text-2xl font-mono font-bold ink-primary mt-1 block">
                  {ticketsKpis.total}
                </span>
                <div className="text-[11px] ink-secondary mt-0.5 flex items-center justify-between">
                  <span>{ticketsKpis.inProgressCount} in progress</span>
                  <span className="ink-accent font-medium">Concierge</span>
                </div>
              </div>

              <div className="p-4 rounded-2xl surface-card border border-theme">
                <span className="text-[10px] uppercase font-bold ink-secondary tracking-wider block">Open (Awaiting Reply)</span>
                <span className={`text-2xl font-mono font-bold mt-1 block ${ticketsKpis.openCount > 0 ? "ink-danger" : "ink-success"}`}>
                  {ticketsKpis.openCount}
                </span>
                <div className="text-[11px] ink-secondary mt-0.5 flex items-center justify-between">
                  <span>Client attention queue</span>
                  <span className={ticketsKpis.openCount > 0 ? "ink-danger font-medium" : "ink-success font-medium"}>
                    {ticketsKpis.openCount > 0 ? "Pending SLA" : "Cleared ✓"}
                  </span>
                </div>
              </div>

              <div className="p-4 rounded-2xl surface-card border border-theme">
                <span className="text-[10px] uppercase font-bold ink-secondary tracking-wider block">Urgent &amp; High Priority</span>
                <span className={`text-2xl font-mono font-bold mt-1 block ${ticketsKpis.highUrgentCount > 0 ? "ink-warning" : "ink-info"}`}>
                  {ticketsKpis.highUrgentCount}
                </span>
                <div className="text-[11px] ink-secondary mt-0.5 flex items-center justify-between">
                  <span>Alterations &amp; Damages</span>
                  <span className="ink-warning font-medium">Priority Queue</span>
                </div>
              </div>

              <div className="p-4 rounded-2xl surface-card border border-theme">
                <span className="text-[10px] uppercase font-bold ink-secondary tracking-wider block">Resolved &amp; Closed</span>
                <span className="text-2xl font-mono font-bold ink-success mt-1 block">
                  {ticketsKpis.resolvedCount}
                </span>
                <div className="text-[11px] ink-secondary mt-0.5 flex items-center justify-between">
                  <span>Satisfied Patrons</span>
                  <span className="ink-success font-medium">
                    {ticketsKpis.total > 0 ? Math.round((ticketsKpis.resolvedCount / ticketsKpis.total) * 100) : 100}%
                  </span>
                </div>
              </div>
            </div>

            {/* Dual-View SVG Donut: Status vs Category Breakdown */}
            <div className="p-5 rounded-2xl surface-card border border-theme space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-theme pb-3">
                <div>
                  <h3 className="text-xs uppercase font-bold ink-accent tracking-wider">
                    {ticketDonutData.title}
                  </h3>
                  <p className="text-[11px] ink-secondary mt-0.5">
                    Concierge response telemetry and operational category distribution.
                  </p>
                </div>
                <div className="flex items-center gap-1 surface-inset p-1 rounded-xl border border-theme">
                  <button
                    type="button"
                    onClick={() => {
                      setTicketDonutView("STATUS");
                      setHoveredTicketSlice(null);
                    }}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors ${
                      ticketDonutView === "STATUS" ? "btn-raised-primary shadow-xs" : "ink-secondary hover:opacity-90"
                    }`}
                  >
                    Status Distribution
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTicketDonutView("CATEGORY");
                      setHoveredTicketSlice(null);
                    }}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors ${
                      ticketDonutView === "CATEGORY" ? "btn-raised-primary shadow-xs" : "ink-secondary hover:opacity-90"
                    }`}
                  >
                    Category Breakdown
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-center">
                <div className="p-4 rounded-xl surface-inset border border-theme flex flex-col sm:flex-row items-center justify-around gap-6">
                  {/* SVG Donut Visual */}
                  <div className="relative w-44 h-44 shrink-0 flex items-center justify-center">
                    {(() => {
                      const r = 38;
                      const c = 2 * Math.PI * r;
                      let accumulatedPct = 0;
                      return (
                        <svg className="w-full h-full -rotate-90 transform" viewBox="0 0 100 100">
                          <circle cx="50" cy="50" r={r} fill="transparent" stroke={palette.track} strokeWidth="13" />
                          {ticketDonutData.slices.map((slice) => {
                            const strokeLength = (slice.pct / 100) * c;
                            const strokeGap = c - strokeLength;
                            const currentOffset = (accumulatedPct / 100) * c;
                            accumulatedPct += slice.pct;
                            const isHovered = hoveredTicketSlice === slice.id;

                            return (
                              <circle
                                key={slice.id}
                                cx="50"
                                cy="50"
                                r={r}
                                fill="transparent"
                                stroke={slice.color}
                                strokeWidth={isHovered ? 17 : 13}
                                strokeDasharray={`${strokeLength} ${strokeGap}`}
                                strokeDashoffset={-currentOffset}
                                onMouseEnter={() => setHoveredTicketSlice(slice.id)}
                                onMouseLeave={() => setHoveredTicketSlice(null)}
                                className="transition-all duration-300 cursor-pointer"
                                style={{ opacity: hoveredTicketSlice && !isHovered ? 0.45 : 1 }}
                              >
                                <title>{`${slice.label}: ${slice.count} (${slice.pct}%)`}</title>
                              </circle>
                            );
                          })}
                        </svg>
                      );
                    })()}

                    {/* Donut Center Label */}
                    <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none select-none text-center px-4">
                      <span className="text-2xl font-mono font-bold ink-primary tracking-tight">
                        {hoveredTicketSlice
                          ? ticketDonutData.slices.find((s) => s.id === hoveredTicketSlice)?.count
                          : ticketDonutData.centerNumber}
                      </span>
                      <span className="text-[9px] uppercase font-bold ink-accent tracking-wider max-w-[85px] leading-tight mt-0.5 line-clamp-2">
                        {hoveredTicketSlice
                          ? ticketDonutData.slices.find((s) => s.id === hoveredTicketSlice)?.label
                          : ticketDonutData.centerLabel}
                      </span>
                    </div>
                  </div>

                  {/* Dynamic Legend List */}
                  <div className="flex-1 w-full space-y-1.5 max-h-48 overflow-y-auto pr-1">
                    {ticketDonutData.slices.map((slice) => {
                      const isHovered = hoveredTicketSlice === slice.id;
                      return (
                        <div
                          key={slice.id}
                          onMouseEnter={() => setHoveredTicketSlice(slice.id)}
                          onMouseLeave={() => setHoveredTicketSlice(null)}
                          className={`flex items-center justify-between p-1.5 rounded-lg text-xs cursor-pointer transition-all ${
                            isHovered ? "surface-sub ink-primary" : "hover:surface-sub ink-secondary"
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: slice.color }} />
                            <span className="truncate text-[11px]">{slice.label}</span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0 font-mono text-[11px]">
                            <span className="font-semibold ink-primary">{slice.count}</span>
                            <span className="ink-muted text-[10px]">({slice.pct}%)</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Studio Concierge Protocol Summary */}
                <div className="p-4 rounded-xl surface-inset border border-theme space-y-3 text-xs">
                  <h4 className="text-xs uppercase font-bold ink-accent tracking-wider">
                    Tavistra Studio Concierge Operating SLA (Decision 0006)
                  </h4>
                  <div className="space-y-2">
                    <div className="p-2 rounded-lg surface-card border border-theme">
                      <strong className="ink-primary block font-medium">Inbound Desk Hours &amp; Routing:</strong>
                      <span className="ink-secondary text-[11px]">
                        Mon–Fri 10:00–17:00 IST via <code className="ink-accent">support@tavistra.com</code> and <code className="ink-accent">concierge@tavistra.in</code>.
                      </span>
                    </div>
                    <div className="p-2 rounded-lg surface-card border border-theme">
                      <strong className="ink-primary block font-medium">7-Day Grace Alteration Priority:</strong>
                      <span className="ink-secondary text-[11px]">
                        Pre-production alteration requests received during the 7-day grace window auto-tag with high urgency and require &lt;4h first response.
                      </span>
                    </div>
                  </div>
                  <div className="pt-1 text-[11px] ink-muted border-t border-theme flex justify-between">
                    <span>Target First Response: &lt; 4 Hours</span>
                    <span>Statutory Resolution: &lt; 24 Hours</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Filter Bar */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 surface-sub p-3.5 rounded-2xl border border-theme">
              {/* Search */}
              <div>
                <label htmlFor="tav-ticket-client-email-order-12" className="block text-[10px] font-semibold uppercase tracking-wider ink-secondary mb-1">
                  Search Tickets
                </label>
                <input
                  aria-label="Ticket #, client, email, order..."
                  name="tav_ticket_client_email_order_12"
                  id="tav-ticket-client-email-order-12"
                  type="text"
                  placeholder="Ticket #, client, email, order..."
                  value={ticketSearchQuery}
                  onChange={(e) => setTicketSearchQuery(e.target.value)}
                  className="input-theme w-full rounded-xl border px-3 py-2 text-xs"
                />
              </div>

              {/* Status Filter */}
              <div>
                <label htmlFor="tav-ticketstatusfilter-13" className="block text-[10px] font-semibold uppercase tracking-wider ink-secondary mb-1">
                  Status
                </label>
                <select
                  aria-label="ticketStatusFilter"
                  name="tav_ticketstatusfilter_13"
                  id="tav-ticketstatusfilter-13"
                  value={ticketStatusFilter}
                  onChange={(e) => setTicketStatusFilter(e.target.value)}
                  className="input-theme w-full rounded-xl border px-3 py-2 text-xs"
                >
                  <option value="ALL">All Statuses ({tickets.length})</option>
                  <option value="OPEN">Open (Awaiting Response) ({ticketsKpis.openCount})</option>
                  <option value="IN_PROGRESS">In Progress ({ticketsKpis.inProgressCount})</option>
                  <option value="RESOLVED">Resolved ({ticketsKpis.resolvedCount})</option>
                </select>
              </div>

              {/* Priority Filter */}
              <div>
                <label htmlFor="tav-ticketpriorityfilter-14" className="block text-[10px] font-semibold uppercase tracking-wider ink-secondary mb-1">
                  Priority
                </label>
                <select
                  aria-label="ticketPriorityFilter"
                  name="tav_ticketpriorityfilter_14"
                  id="tav-ticketpriorityfilter-14"
                  value={ticketPriorityFilter}
                  onChange={(e) => setTicketPriorityFilter(e.target.value)}
                  className="input-theme w-full rounded-xl border px-3 py-2 text-xs"
                >
                  <option value="ALL">All Priorities</option>
                  <option value="NORMAL">Normal Priority</option>
                  <option value="HIGH">High Priority</option>
                  <option value="URGENT">Urgent Priority</option>
                </select>
              </div>

              {/* Category Filter */}
              <div>
                <label htmlFor="tav-ticketcategoryfilter-15" className="block text-[10px] font-semibold uppercase tracking-wider ink-secondary mb-1">
                  Category
                </label>
                <select
                  aria-label="ticketCategoryFilter"
                  name="tav_ticketcategoryfilter_15"
                  id="tav-ticketcategoryfilter-15"
                  value={ticketCategoryFilter}
                  onChange={(e) => setTicketCategoryFilter(e.target.value)}
                  className="input-theme w-full rounded-xl border px-3 py-2 text-xs"
                >
                  <option value="ALL">All Categories</option>
                  <option value="ORDER_INQUIRY">Order Inquiry</option>
                  <option value="SPEC_ALTERATION">Spec Alteration</option>
                  <option value="DELIVERY_SCHEDULE">Delivery Schedule</option>
                  <option value="DAMAGE_REPORT">Damage Report</option>
                  <option value="CANCELLATION">Cancellation &amp; Refund</option>
                  <option value="GENERAL_ASSISTANCE">General Assistance</option>
                </select>
              </div>
            </div>

            {/* Main Workbench: Left List + Right Thread */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left Column: Tickets Worklist (Span 5) */}
              <div className="lg:col-span-5 space-y-3 max-h-[750px] overflow-y-auto pr-1">
                {filteredTickets.length === 0 ? (
                  <div className="p-8 text-center rounded-2xl surface-card border border-theme text-xs ink-secondary">
                    No support tickets match the selected filters.
                  </div>
                ) : (
                  filteredTickets.map((t) => (
                    <div
                      key={t.id}
                      onClick={() => setSelectedTicket(t)}
                      className={`p-4 rounded-2xl border cursor-pointer transition-all ${
                        selectedTicket?.id === t.id
                          ? "surface-sub border-theme-strong"
                          : "surface-card border-theme hover:border-theme"
                      }`}
                    >
                      <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold ink-primary">{t.ticketNumber}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider ${
                              t.priority === "URGENT"
                                ? "badge-danger"
                                : t.priority === "HIGH"
                                ? "badge-warning"
                                : "surface-sub ink-secondary"
                            }`}
                          >
                            {t.priority}
                          </span>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                            t.status === "OPEN"
                              ? "badge-danger"
                              : t.status === "IN_PROGRESS"
                              ? "badge-warning"
                              : "badge-success"
                          }`}
                        >
                          {t.status}
                        </span>
                      </div>

                      <h4 className="text-xs font-semibold ink-primary line-clamp-1">{t.subject}</h4>
                      
                      <div className="flex items-center justify-between text-[11px] ink-secondary mt-1.5">
                        <span className="truncate">{t.customerName}</span>
                        <span className="text-[10px] uppercase font-mono px-1.5 py-0.5 rounded surface-inset ink-secondary">
                          {t.category ? t.category.replace(/_/g, " ") : "GENERAL"}
                        </span>
                      </div>

                      {t.orderNumber && (
                        <div className="mt-2 text-[10px] font-mono ink-accent">
                          Linked Consignment: {t.orderNumber}
                        </div>
                      )}

                      <span className="text-[10px] ink-muted block mt-2">{t.createdAt}</span>
                    </div>
                  ))
                )}
              </div>

              {/* Right Column: Ticket Conversation & Resolution Panel (Span 7) */}
              <div className="lg:col-span-7 rounded-2xl surface-card border border-theme p-6 space-y-5">
                {selectedTicket ? (
                  <>
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-theme pb-4 gap-4">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono font-bold text-sm ink-primary">
                            {selectedTicket.ticketNumber}
                          </span>
                          {selectedTicket.orderNumber && (
                            <button
                              type="button"
                              onClick={() => {
                                const matched = orders.find(
                                  (o) => o.id === selectedTicket.orderNumber || o.orderNumber === selectedTicket.orderNumber
                                );
                                if (matched) {
                                  setSelectedOrder(matched);
                                } else {
                                  setActionFeedback({
                                    type: "error",
                                    text: `Consignment ${selectedTicket.orderNumber} not found in database.`,
                                  });
                                }
                              }}
                              className="font-mono text-xs ink-accent surface-sub px-2 py-0.5 rounded border border-theme hover:border-theme-strong transition-colors flex items-center gap-1"
                              title="Click to inspect consignment details in-place modal without navigating away"
                            >
                              <span>🔍 Linked: {selectedTicket.orderNumber}</span>
                            </button>
                          )}
                          <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded surface-sub ink-secondary">
                            {selectedTicket.category.replace(/_/g, " ")}
                          </span>
                        </div>
                        <h3 className="font-semibold text-sm ink-primary mt-1.5">{selectedTicket.subject}</h3>
                        <p className="text-xs ink-secondary mt-0.5">
                          Client: <strong className="ink-primary">{selectedTicket.customerName}</strong> ({selectedTicket.phone}) · {selectedTicket.email}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 flex-wrap">
                        {/* Simulate Client Reply Toggle */}
                        <button
                          type="button"
                          onClick={() => {
                            setSimReplyInput("Thank you for the update. The revised dimensions and schedule work cleanly for our site team.");
                            setIsSimulatingReply((prev) => !prev);
                          }}
                          className="btn-raised btn-raised-neutral px-3 py-1.5 text-xs flex items-center gap-1.5"
                          title="Simulate inbound message from client to test two-way threading"
                        >
                          <span>⚡</span>
                          <span>Simulate Client Reply</span>
                        </button>

                        {/* Status dropdown */}
                        <select
                  aria-label="selectedTicket.status"
                  name="tav_selectedticket_status_16"
                  id="tav-selectedticket-status-16"
                          value={selectedTicket.status}
                          onChange={(e) =>
                            handleUpdateTicketStatus(
                              selectedTicket.id,
                              e.target.value as "OPEN" | "IN_PROGRESS" | "RESOLVED"
                            )
                          }
                          className="input-theme rounded-lg border px-2.5 py-1.5 text-xs"
                        >
                          <option value="OPEN">Open</option>
                          <option value="IN_PROGRESS">In Progress</option>
                          <option value="RESOLVED">Resolved</option>
                        </select>

                        {/* Priority dropdown */}
                        <select
                  aria-label="selectedTicket.priority"
                  name="tav_selectedticket_priority_17"
                  id="tav-selectedticket-priority-17"
                          value={selectedTicket.priority}
                          onChange={(e) =>
                            handleUpdateTicketPriority(
                              selectedTicket.id,
                              e.target.value as "NORMAL" | "HIGH" | "URGENT"
                            )
                          }
                          className="input-theme rounded-lg border px-2.5 py-1.5 text-xs"
                        >
                          <option value="NORMAL">Normal Priority</option>
                          <option value="HIGH">High Priority</option>
                          <option value="URGENT">Urgent Priority</option>
                        </select>

                        {/* One-click Resolve Button */}
                        <button
                type="button"
                          onClick={() => handleResolveTicket(selectedTicket.id)}
                          disabled={selectedTicket.status === "RESOLVED"}
                          className="px-3 py-1.5 rounded-lg badge-success text-xs font-semibold hover:bg-emerald-900 disabled:opacity-40 transition-colors"
                        >
                          {selectedTicket.status === "RESOLVED" ? "✓ Resolved" : "Mark Resolved"}
                        </button>
                      </div>
                    </div>

                    {isSimulatingReply && (
                      <div className="p-3 rounded-xl surface-inset border border-theme-strong space-y-2 text-xs">
                        <div className="flex items-center justify-between">
                          <label htmlFor="sim-ticket-reply" className="font-semibold ink-accent">
                            Simulate Inbound Reply from {selectedTicket.customerName}
                          </label>
                          <button
                            type="button"
                            onClick={() => setIsSimulatingReply(false)}
                            className="btn-raised btn-raised-neutral px-2 py-0.5 text-[10px]"
                          >
                            Cancel
                          </button>
                        </div>
                        <div className="flex gap-2">
                          <input
                            id="sim-ticket-reply"
                            name="simReplyInput"
                            aria-label="Simulate inbound client reply"
                            type="text"
                            value={simReplyInput}
                            onChange={(e) => setSimReplyInput(e.target.value)}
                            className="input-theme flex-1 rounded-lg px-3 py-1.5 text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              if (!simReplyInput.trim()) return;
                              handleSimulateClientReply(selectedTicket.id, simReplyInput.trim());
                              setIsSimulatingReply(false);
                              setSimReplyInput("");
                            }}
                            className="btn-raised btn-raised-emerald px-3 py-1.5 text-xs"
                          >
                            Post Reply
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Messages Thread */}
                    <div className="space-y-3 max-h-96 overflow-y-auto pr-2">
                      {selectedTicket.messages.map((msg) => (
                        <div
                          key={msg.id}
                          className={`p-4 rounded-xl text-xs space-y-1.5 ${
                            msg.sender === "CUSTOMER"
                              ? "surface-sub border border-theme ink-secondary"
                              : "surface-sub border border-theme-strong ink-warning"
                          }`}
                        >
                          <div className="flex justify-between items-center text-[11px] font-semibold">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[9px] uppercase tracking-wider ${
                                  msg.sender === "STAFF"
                                    ? "btn-raised-primary shadow-xs"
                                    : "surface-sub ink-primary"
                                }`}
                              >
                                {msg.sender === "STAFF" ? "Studio Staff" : "Client"}
                              </span>
                              <span>{msg.authorName}</span>
                            </div>
                            <span className="ink-secondary font-normal">{msg.timestamp}</span>
                          </div>
                          <p className="leading-relaxed whitespace-pre-line">{msg.text}</p>
                        </div>
                      ))}
                    </div>

                    {/* Reply Form & Quick Snippets */}
                    <div className="pt-3 border-t border-theme space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <label htmlFor="tav-type-official-studio-respons-18" className="block text-[11px] font-semibold uppercase tracking-wider ink-secondary">
                          Compose Staff Response (Dispatches luxury email to client)
                        </label>
                        {/* Quick Snippets */}
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[10px] ink-muted">Quick Snippets:</span>
                          <button
                            type="button"
                            onClick={() =>
                              setTicketReplyText(
                                "Greetings. We acknowledge your alteration request. Since your consignment is within the statutory 7-day grace period, this specification change carries zero surcharge and has been forwarded directly to the master metalworker."
                              )
                            }
                            className="text-[10px] px-2 py-0.5 rounded surface-inset hover:surface-sub ink-accent border border-theme transition-colors"
                          >
                            7-Day Grace
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setTicketReplyText(
                                "Dear Patron, your bespoke work has passed final dimensional and surface inspection. Wooden timber crating is scheduled today, and insured carrier tracking details will be generated shortly."
                              )
                            }
                            className="text-[10px] px-2 py-0.5 rounded surface-inset hover:surface-sub ink-accent border border-theme transition-colors"
                          >
                            Crating Update
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setTicketReplyText(
                                "Please find your statutory GST Tax Invoice (Rule 46 compliant) generated and recorded against your practice identifier. You can inspect or download it from your client portal."
                              )
                            }
                            className="text-[10px] px-2 py-0.5 rounded surface-inset hover:surface-sub ink-accent border border-theme transition-colors"
                          >
                            GST Invoice
                          </button>
                        </div>
                      </div>

                      <textarea
                  aria-label="Type official studio response or operational instructions for the client..."
                  name="tav_type_official_studio_respons_18"
                  id="tav-type-official-studio-respons-18"
                        rows={3}
                        placeholder="Type official studio response or operational instructions for the client..."
                        value={ticketReplyText}
                        onChange={(e) => setTicketReplyText(e.target.value)}
                        className="input-theme w-full rounded-xl border p-3 text-xs font-mono leading-relaxed"
                      />
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] ink-secondary">
                          Posting will automatically update ticket status to <strong className="ink-warning">IN_PROGRESS</strong>.
                        </span>
                        <button
                type="button"
                          onClick={handleSendTicketReply}
                          disabled={!ticketReplyText.trim()}
                          className="btn-raised btn-raised-neutral px-5 py-2 rounded-xl font-semibold text-xs disabled:opacity-40 transition-colors"
                        >
                          Send Official Reply
                        </button>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="text-center py-24 text-xs ink-secondary">
                    Select a support ticket from the list to inspect thread history and post official studio responses.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 6: CUSTOMERS & PROFILES */}
        {activeTab === "CLIENT_CONCIERGE" && conciergeSubTab === "CUSTOMERS" && (
          <div className="space-y-6">
            {/* Header with Title & Aggregate Summary */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-theme pb-3">
              <div>
                <h2 className="text-base font-semibold ink-primary">Client Directory & Patron Profiles</h2>
                <p className="text-xs ink-secondary">
                  Architectural practices, corporate GSTIN identifiers, and lifetime consignment histories.
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="px-3 py-1 rounded-full surface-card border border-theme text-xs font-mono ink-accent">
                  {customersKpis.totalCount} Registered Accounts · {formatPrice(customersKpis.totalLifetimeSpend)} Directory Spend
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setTempEnterprise(String(tierThresholds.enterpriseRupees));
                    setTempPrime(String(tierThresholds.primeRupees));
                    setIsTierModalOpen(true);
                  }}
                  className="flex items-center gap-1.5 px-3 py-1 rounded-full surface-inset border border-theme text-xs font-semibold ink-accent hover:surface-sub hover:opacity-90 transition-colors"
                  title="Configure threshold values for Enterprise & Prime tiers"
                >
                  <span>⚙ Configure Tiers</span>
                  <span className="text-[10px] ink-secondary">({formatPrice(tierThresholds.enterpriseRupees)}+)</span>
                </button>
              </div>
            </div>

            {/* Top 4 KPI Pulse Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-2xl surface-card border border-theme p-4 flex flex-col justify-between">
                <div className="flex items-center justify-between text-xs ink-secondary">
                  <span className="font-medium uppercase tracking-wider text-[10px]">Registered Accounts</span>
                  <span className="text-base">👤</span>
                </div>
                <div className="my-2">
                  <span className="text-2xl font-mono font-bold ink-primary">{customersKpis.totalCount}</span>
                </div>
                <div className="text-[11px] ink-secondary flex items-center justify-between">
                  <span>{customersKpis.activePatronsCount} active patrons</span>
                  <span className="ink-muted font-mono">{customersKpis.prospectsCount} prospects</span>
                </div>
              </div>

              <div className="rounded-2xl surface-card border border-theme p-4 flex flex-col justify-between">
                <div className="flex items-center justify-between text-xs ink-secondary">
                  <span className="font-medium uppercase tracking-wider text-[10px]">Lifetime Directory Spend</span>
                  <span className="text-base">💼</span>
                </div>
                <div className="my-2">
                  <span className="text-2xl font-mono font-bold ink-accent">{formatPrice(customersKpis.totalLifetimeSpend)}</span>
                </div>
                <div className="text-[11px] ink-secondary flex items-center justify-between">
                  <span>{customersKpis.totalOrdersCount} consignments</span>
                  <span className="ink-accent font-mono">avg {formatPrice(customersKpis.avgOrderValue)}</span>
                </div>
              </div>

              <div className="rounded-2xl surface-card border border-theme p-4 flex flex-col justify-between">
                <div className="flex items-center justify-between text-xs ink-secondary">
                  <span className="font-medium uppercase tracking-wider text-[10px]">Repeat Patronage Rate</span>
                  <span className="text-base">🔄</span>
                </div>
                <div className="my-2">
                  <span className="text-2xl font-mono font-bold ink-success">{customersKpis.repeatRate}%</span>
                </div>
                <div className="text-[11px] ink-secondary">
                  <span>{customersKpis.repeatPatronsCount} patrons with 2+ consignments</span>
                </div>
              </div>

              <div className="rounded-2xl surface-card border border-theme p-4 flex flex-col justify-between">
                <div className="flex items-center justify-between text-xs ink-secondary">
                  <span className="font-medium uppercase tracking-wider text-[10px]">B2B & Enterprise Accounts</span>
                  <span className="text-base">🏢</span>
                </div>
                <div className="my-2">
                  <span className="text-2xl font-mono font-bold ink-warning">{customersKpis.gstinCount} GSTIN</span>
                </div>
                <div className="text-[11px] ink-secondary flex items-center justify-between">
                  <span>{customersKpis.highValueCount} Enterprise (₹50k+)</span>
                  <span className="ink-success font-semibold">100% Tax Compliant</span>
                </div>
              </div>
            </div>

            {/* Visual Intelligence Grid: Interactive Donut + Studio Governance Card */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Interactive Donut Chart (7 cols) */}
              <div className="lg:col-span-7 rounded-2xl surface-card border border-theme p-5 flex flex-col justify-between space-y-4">
                <div className="flex items-center justify-between border-b border-theme pb-3">
                  <div>
                    <h3 className="text-sm font-semibold ink-primary">{customersDonutData.title}</h3>
                    <p className="text-[11px] ink-secondary">Click any segment to filter directory</p>
                  </div>
                  <div className="flex items-center gap-1 surface-inset p-1 rounded-xl border border-theme">
                    <button
                type="button"
                      onClick={() => {
                        setCustomerDonutView("TIER");
                        setHoveredCustomerSlice(null);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold transition-colors ${
                        customerDonutView === "TIER"
                          ? "btn-raised-primary shadow-xs"
                          : "ink-secondary hover:opacity-90"
                      }`}
                    >
                      Spend Tiers ({customers.length})
                    </button>
                    <button
                type="button"
                      onClick={() => {
                        setCustomerDonutView("ACCOUNT_TYPE");
                        setHoveredCustomerSlice(null);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold transition-colors ${
                        customerDonutView === "ACCOUNT_TYPE"
                          ? "btn-raised-primary shadow-xs"
                          : "ink-secondary hover:opacity-90"
                      }`}
                    >
                      Practice & Tax ({customers.length})
                    </button>
                  </div>
                </div>

                {/* Clear Filter Label Banner */}
                {customerFilter !== "ALL" && (
                  <div className="flex items-center justify-between px-3.5 py-2 rounded-xl badge-warning border border-theme-strong text-xs ink-warning">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold flex items-center gap-1.5">
                        <span>🔍</span>
                        <span>Filtered By:</span>
                      </span>
                      <span className="px-2 py-0.5 rounded-md surface-card font-mono text-[11px] font-bold border border-theme-strong ink-warning">
                        Filter: {customerFilter}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCustomerFilter("ALL")}
                      className="btn-raised btn-raised-sand px-2.5 py-1 text-[11px] font-semibold cursor-pointer flex items-center gap-1"
                      title="Clear active customer filter"
                    >
                      <span>✕</span>
                      <span>Clear Filter</span>
                    </button>
                  </div>
                )}

                <div className="flex flex-col sm:flex-row items-center justify-around gap-6 py-2">
                  {/* SVG Donut Visual */}
                  <div className="relative w-44 h-44 shrink-0 flex items-center justify-center">
                    {(() => {
                      const r = 38;
                      const c = 2 * Math.PI * r;
                      let accumulatedPct = 0;
                      return (
                        <svg className="w-full h-full -rotate-90 transform" viewBox="0 0 100 100">
                          <circle
                            cx="50"
                            cy="50"
                            r={r}
                            fill="transparent"
                            stroke={palette.track}
                            strokeWidth="13"
                          />
                          {customersDonutData.slices.map((slice) => {
                            const strokeLength = (slice.pct / 100) * c;
                            const strokeGap = c - strokeLength;
                            const currentOffset = (accumulatedPct / 100) * c;
                            accumulatedPct += slice.pct;
                            const isHovered = hoveredCustomerSlice === slice.id;

                            return (
                              <circle
                                key={slice.id}
                                cx="50"
                                cy="50"
                                r={r}
                                fill="transparent"
                                stroke={slice.color}
                                strokeWidth={isHovered ? 17 : 13}
                                strokeDasharray={`${strokeLength} ${strokeGap}`}
                                strokeDashoffset={-currentOffset}
                                onMouseEnter={() => setHoveredCustomerSlice(slice.id)}
                                onMouseLeave={() => setHoveredCustomerSlice(null)}
                                onClick={() => {
                                  if ('filterKey' in slice && slice.filterKey) {
                                    setCustomerFilter(slice.filterKey as any);
                                  }
                                }}
                                className="transition-all duration-300 cursor-pointer"
                                style={{
                                  opacity: hoveredCustomerSlice && !isHovered ? 0.45 : 1,
                                }}
                              >
                                <title>{`${slice.label}: ${slice.count} (${slice.pct}%) - Click to filter`}</title>
                              </circle>
                            );
                          })}
                        </svg>
                      );
                    })()}

                    {/* Donut Center Hub Info */}
                    <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none select-none text-center px-4">
                      <span className="text-2xl font-mono font-bold ink-primary tracking-tight">
                        {hoveredCustomerSlice
                          ? customersDonutData.slices.find((s) => s.id === hoveredCustomerSlice)?.count
                          : customersDonutData.centerNumber}
                      </span>
                      <span className="text-[9px] uppercase font-bold ink-accent tracking-wider max-w-[85px] leading-tight mt-0.5 line-clamp-2">
                        {hoveredCustomerSlice
                          ? customersDonutData.slices.find((s) => s.id === hoveredCustomerSlice)?.label
                          : customersDonutData.centerLabel}
                      </span>
                    </div>
                  </div>

                  {/* Dynamic Legend List */}
                  <div className="flex-1 w-full space-y-1.5 max-h-48 overflow-y-auto pr-1">
                    {customersDonutData.slices.map((slice) => {
                      const isHovered = hoveredCustomerSlice === slice.id;
                      return (
                        <div
                          key={slice.id}
                          onMouseEnter={() => setHoveredCustomerSlice(slice.id)}
                          onMouseLeave={() => setHoveredCustomerSlice(null)}
                          onClick={() => {
                            if ('filterKey' in slice && slice.filterKey) {
                              setCustomerFilter(slice.filterKey as any);
                            }
                          }}
                          className={`flex items-center justify-between p-1.5 rounded-lg text-xs cursor-pointer transition-all ${
                            isHovered ? "surface-sub ink-primary" : "hover:surface-sub ink-secondary"
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="h-2.5 w-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: slice.color }}
                            />
                            <span className="truncate text-[11px] font-medium">{slice.label}</span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-mono ink-primary text-[11px] font-bold">{slice.count}</span>
                            <span className="text-[10px] ink-muted font-mono">({slice.pct}%)</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Studio Client Governance & Privacy Card (5 cols) */}
              <div className="lg:col-span-5 rounded-2xl surface-card border border-theme p-5 space-y-3.5">
                <div className="border-b border-theme pb-2.5">
                  <h3 className="text-sm font-semibold ink-primary">Client Governance &amp; Privacy</h3>
                  <p className="text-[11px] ink-secondary">Statutory data protection &amp; tax compliance</p>
                </div>
                <div className="space-y-2.5 text-xs">
                  <div className="p-2.5 rounded-xl surface-sub border border-theme flex gap-2.5">
                    <span className="ink-accent font-mono font-bold text-xs shrink-0 mt-0.5">01</span>
                    <div>
                      <strong className="ink-primary block text-[11px]">DPDP 2023 Statutory Safeguards</strong>
                      <p className="text-[10px] ink-secondary leading-relaxed">
                        Personal contact numbers, addresses, and architectural blueprints are encrypted and restricted to authorized production &amp; delivery staff.
                      </p>
                    </div>
                  </div>

                  <div className="p-2.5 rounded-xl surface-sub border border-theme flex gap-2.5">
                    <span className="ink-accent font-mono font-bold text-xs shrink-0 mt-0.5">02</span>
                    <div>
                      <strong className="ink-primary block text-[11px]">Corporate GSTIN Tax Identifiers</strong>
                      <p className="text-[10px] ink-secondary leading-relaxed">
                        Verified GSTIN accounts automatically receive statutory B2B tax invoices with CGST/SGST/IGST breakdown and eligible input tax credit.
                      </p>
                    </div>
                  </div>

                  <div className="p-2.5 rounded-xl surface-sub border border-theme flex gap-2.5">
                    <span className="ink-accent font-mono font-bold text-xs shrink-0 mt-0.5">03</span>
                    <div>
                      <strong className="ink-primary block text-[11px]">Lifetime Account Unification</strong>
                      <p className="text-[10px] ink-secondary leading-relaxed">
                        Consignments, trade briefs, and formal 30-day locked proposals matching email addresses are unified into patron dossiers for lifetime VIP service.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Search Bar & Filter Pills Tray */}
            <div className="rounded-2xl surface-card border border-theme p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                {/* Status Filter Pills */}
                <div className="flex items-center gap-1.5 flex-wrap text-xs">
                  <span className="text-[10px] uppercase font-bold ink-muted tracking-wider mr-1">Roster Filter:</span>
                  {(
                    [
                      { id: "ALL", label: `All (${customers.length})` },
                      { id: "ACTIVE", label: `Active Patrons (${customersKpis.activePatronsCount})` },
                      { id: "GUESTS", label: `Guest Checkouts (${customers.filter((c) => c.isRegistered === false).length})` },
                      { id: "HIGH_VALUE", label: `Enterprise ${formatPrice(tierThresholds.enterpriseRupees)}+ (${customersKpis.highValueCount})` },
                      { id: "GSTIN", label: `GSTIN Verified (${customersKpis.gstinCount})` },
                      { id: "PROSPECTS", label: `Prospects (${customersKpis.prospectsCount})` },
                    ] as const
                  ).map((st) => (
                    <button
                type="button"
                      key={st.id}
                      onClick={() => setCustomerFilter(st.id as any)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                        customerFilter === st.id
                          ? "btn-raised-primary shadow-xs"
                          : "surface-inset ink-secondary hover:opacity-90 border border-theme"
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>

                {/* Search Input */}
                <div className="relative min-w-[260px] flex-1 max-w-md">
                  <input
                  aria-label="Search patron, practice, email, phone, GSTIN, PIN..."
                  name="tav_search_patron_practice_email_19"
                  id="tav-search-patron-practice-email-19"
                    type="text"
                    placeholder="Search patron, practice, email, phone, GSTIN, PIN..."
                    value={customerSearchQuery}
                    onChange={(e) => setCustomerSearchQuery(e.target.value)}
                    className="input-theme w-full rounded-xl border px-3.5 py-1.5 text-xs"
                  />
                  {customerSearchQuery && (
                    <button
                type="button"
                      onClick={() => setCustomerSearchQuery("")}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs ink-secondary hover:opacity-90"
                    >
                      ✕
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Client Directory Table */}
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs ink-secondary">
                <span>Showing {filteredCustomers.length} of {customers.length} registered accounts</span>
                {customerFilter !== "ALL" || customerSearchQuery ? (
                  <button
                type="button"
                    onClick={() => {
                      setCustomerFilter("ALL");
                      setCustomerSearchQuery("");
                    }}
                    className="ink-accent hover:underline"
                  >
                    Reset filters
                  </button>
                ) : null}
              </div>

              {filteredCustomers.length === 0 ? (
                <div className="p-8 rounded-2xl surface-card border border-theme text-center text-xs ink-secondary">
                  No client profiles match the active filter or search criteria.
                </div>
              ) : (
                <div className="rounded-2xl border border-theme surface-card overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="surface-sub border-b border-theme text-[11px] uppercase tracking-wider ink-secondary">
                        <tr>
                          <th className="py-3 px-4">Patron &amp; Studio Practice</th>
                          <th className="py-3 px-4">Contact &amp; Geography</th>
                          <th className="py-3 px-4">Tier &amp; Tax ID</th>
                          <th className="py-3 px-4">Consignments</th>
                          <th className="py-3 px-4">Lifetime Spend</th>
                          <th className="py-3 px-4 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-theme">
                        {filteredCustomers.map((c) => {
                          const spend = c.lifetimeSpendRupees || 0;
                          const ordersCount = c.totalOrders || 0;
                          const isHighValue = spend >= tierThresholds.enterpriseRupees;
                          const isPrime = spend >= tierThresholds.primeRupees && spend < tierThresholds.enterpriseRupees;
                          const isStudio = ordersCount > 0 && spend < tierThresholds.primeRupees;

                          return (
                            <tr key={c.id} className="hover:surface-sub transition-colors">
                              <td className="py-4 px-4">
                                <div className="flex items-center gap-2">
                                  <span className="font-semibold ink-primary text-[13px]">{c.name}</span>
                                  <span
                                    className={`text-[9px] px-1.5 py-0.5 rounded font-semibold ${
                                      c.isRegistered === false ? "badge-warning" : "badge-info"
                                    }`}
                                  >
                                    {c.isRegistered === false ? "Guest Checkout" : "Registered"}
                                  </span>
                                  {c.emailVerified && (
                                    <span className="text-[9px] badge-success px-1.5 py-0.5 rounded">
                                      Verified
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11px] ink-accent mt-0.5">
                                  {c.practiceOrStudio || "Private Patron"}
                                </p>
                              </td>
                              <td className="py-4 px-4 ink-secondary">
                                <p className="ink-primary text-[11px] font-mono">{c.email}</p>
                                <p className="text-[11px] mt-0.5">{c.phone}</p>
                                <p className="text-[10px] ink-muted mt-0.5">
                                  {c.city && c.city !== "—" ? `${c.city}, ` : ""}{c.state && c.state !== "—" ? c.state : ""} {c.pincode && c.pincode !== "—" ? `· PIN ${c.pincode}` : ""}
                                </p>
                              </td>
                              <td className="py-4 px-4">
                                <div className="space-y-1">
                                  <div>
                                    <span
                                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                                        isHighValue
                                          ? "badge-warning border-amber-800"
                                          : isPrime
                                          ? "badge-success border-emerald-800"
                                          : isStudio
                                          ? "badge-info border-sky-800"
                                          : "surface-sub ink-muted border-theme"
                                      }`}
                                    >
                                      {isHighValue
                                        ? `Enterprise (${formatPrice(tierThresholds.enterpriseRupees)}+)`
                                        : isPrime
                                        ? `Prime (${formatPrice(tierThresholds.primeRupees)}+)`
                                        : isStudio
                                        ? "Studio Patron"
                                        : "Registered Prospect"}
                                    </span>
                                  </div>
                                  <div>
                                    {c.gstin ? (
                                      <span className="font-mono text-[10px] ink-success badge-success px-2 py-0.5 rounded inline-block">
                                        GSTIN: {c.gstin}
                                      </span>
                                    ) : (
                                      <span className="text-[10px] ink-muted">Retail (No GSTIN)</span>
                                    )}
                                  </div>
                                </div>
                              </td>
                              <td className="py-4 px-4">
                                <span className="font-mono text-sm font-bold ink-primary">{ordersCount}</span>
                                <span className="block text-[10px] ink-muted">
                                  {ordersCount === 1 ? "1 order" : `${ordersCount} orders`}
                                </span>
                              </td>
                              <td className="py-4 px-4">
                                <span className="font-mono text-sm font-bold ink-accent">{formatPrice(spend)}</span>
                                {ordersCount > 0 && (
                                  <span className="block text-[10px] ink-muted font-mono">
                                    avg {formatPrice(Math.round(spend / ordersCount))}
                                  </span>
                                )}
                              </td>
                              <td className="py-4 px-4 text-right">
                                <div className="flex items-center justify-end gap-1.5 flex-wrap">
                                  <button
                type="button"
                                    onClick={() => setSelectedCustomer(c)}
                                    className="px-3 py-1.5 rounded-lg badge-warm text-xs font-semibold ink-primary transition-colors"
                                  >
                                    View Dossier
                                  </button>
                                  {ordersCount > 0 && (
                                    <button
                type="button"
                                      onClick={() => {
                                        setOrderSearch(c.email);
                                        navigateTo("CONSIGNMENTS", "ORDERS");
                                      }}
                                      className="px-2.5 py-1.5 rounded-lg surface-inset border border-theme text-[11px] font-semibold ink-success hover:surface-sub transition-colors"
                                      title="Filter Orders for this client"
                                    >
                                      Orders ↗
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB: INQUIRIES & PROPOSALS (TAV-07) */}
        {activeTab === "CLIENT_CONCIERGE" && conciergeSubTab === "PROPOSALS" && (
          <div className="space-y-6">
            {/* Header */}
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-theme pb-4">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-semibold ink-primary">Commercial Inquiries &amp; 30-Day Architectural Proposals</h2>
                  <span className="px-2 py-0.5 rounded text-[10px] font-mono font-semibold surface-sub ink-accent border border-theme">
                    TAV-07 Price Protection
                  </span>
                </div>
                <p className="text-xs ink-secondary mt-0.5">
                  Architectural trade inquiries, locked 30-day proposals (TAV-07), and verified 25% production advance conversions.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {canCreateQuote ? (
                  <button
                type="button"
                    onClick={() => {
                      setProposalForm({
                        inquiryId: "",
                        customerName: "",
                        customerEmail: "",
                        customerPhone: "",
                        deliveryPincode: "110001",
                        lineItems: [
                          {
                            name: "Bespoke Walnut Credenza with aged brass trim",
                            finish: "Hand-rubbed oil & antiqued brass",
                            quantity: 1,
                            unitPriceRupees: 65000,
                          },
                        ],
                        deliveryChargeRupees: 3500,
                        estimatedLeadWeeks: 6,
                        notes: "",
                      });
                      setIsProposalModalOpen(true);
                    }}
                    className="px-4 py-2 rounded-xl btn-raised-primary shadow-xs font-semibold text-xs transition-colors shadow-sm"
                  >
                    + Issue Bespoke 30-Day Proposal
                  </button>
                ) : (
                  <div className="px-3 py-1.5 rounded-xl surface-card border border-theme text-[11px] ink-muted">
                    Requires Commerce Admin to Formulate Quotes
                  </div>
                )}
              </div>
            </div>

            {/* Top Metric Pulse Cards (4 Cards) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {/* Card 1: Active Quoted Pipeline */}
              <div className="rounded-2xl border border-theme surface-card p-4 space-y-1">
                <div className="flex items-center justify-between text-xs ink-secondary">
                  <span>Active Quoted Pipeline</span>
                  <span className="ink-accent">●</span>
                </div>
                <div className="text-xl font-bold font-mono ink-primary">
                  {formatPrice(proposalsKpis.activePipelineValue)}
                </div>
                <div className="text-[11px] ink-secondary">
                  {proposalsKpis.activeCount} active 30-day offer{proposalsKpis.activeCount === 1 ? "" : "s"} · 25% queue commitments
                </div>
              </div>

              {/* Card 2: Converted Trade Volume */}
              <div className="rounded-2xl border border-theme surface-card p-4 space-y-1">
                <div className="flex items-center justify-between text-xs ink-secondary">
                  <span>Converted Trade Volume</span>
                  <span className={proposalsKpis.activeAcceptedCount > 0 ? "ink-success" : "ink-muted"}>●</span>
                </div>
                <div className="text-xl font-bold font-mono ink-success">
                  {formatPrice(proposalsKpis.activeAcceptedValue)}
                </div>
                <div className="text-[11px] ink-secondary">
                  {proposalsKpis.activeAcceptedCount > 0
                    ? `${proposalsKpis.activeAcceptedCount} in production (${proposalsKpis.acceptanceRate}% acceptance)`
                    : proposalsKpis.cancelledCount > 0
                    ? `${proposalsKpis.cancelledCount} cancelled & refunded (${formatPrice(proposalsKpis.cancelledValue)})`
                    : "0 active production orders"}
                </div>
              </div>

              {/* Card 3: Incoming Inquiries */}
              <div className="rounded-2xl border border-theme surface-card p-4 space-y-1">
                <div className="flex items-center justify-between text-xs ink-secondary">
                  <span>Architectural Inquiries</span>
                  <span className={proposalsKpis.newInquiriesCount > 0 ? "ink-warning" : "ink-muted"}>●</span>
                </div>
                <div className="text-xl font-bold font-mono ink-primary">
                  {proposalsKpis.newInquiriesCount} <span className="text-xs font-normal ink-secondary">New Briefs</span>
                </div>
                <div className="text-[11px] ink-secondary">
                  {proposalsKpis.quoteIssuedInquiriesCount} quoted · {proposalsKpis.cancelledInquiriesCount} cancelled ({inquiries.length} total)
                </div>
              </div>

              {/* Card 4: 30-Day Price Protection Clock */}
              <div className="rounded-2xl border border-theme surface-card p-4 space-y-1">
                <div className="flex items-center justify-between text-xs ink-secondary">
                  <span>Price Protection Clock</span>
                  <span className="ink-info">●</span>
                </div>
                <div className="text-xl font-bold font-mono ink-info">
                  {proposalsKpis.nearingExpiryCount} <span className="text-xs font-normal ink-secondary">Nearing Expiry</span>
                </div>
                <div className="text-[11px] ink-secondary">
                  TAV-07 guarantee · {proposalsKpis.expiredCount} expired · {proposalsKpis.cancelledCount} cancelled
                </div>
              </div>
            </div>

            {/* Visual Intelligence Section: Donut + Studio Policy Card */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Donut Chart Panel (7 cols) */}
              <div className="lg:col-span-7 rounded-2xl surface-card border border-theme p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-theme pb-3">
                  <div>
                    <h3 className="text-sm font-semibold ink-primary">{proposalsDonutData.title}</h3>
                    <p className="text-[11px] ink-secondary">Interactive distribution across commercial lifecycle</p>
                  </div>
                  <div className="flex items-center gap-1 surface-inset p-1 rounded-xl border border-theme">
                    <button
                type="button"
                      onClick={() => {
                        setProposalsDonutView("PIPELINE");
                        setHoveredProposalSlice(null);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold transition-colors ${
                        proposalsDonutView === "PIPELINE"
                          ? "btn-raised-primary shadow-xs"
                          : "ink-secondary hover:opacity-90"
                      }`}
                    >
                      Funnel Deals ({proposalsDonutView === "PIPELINE" ? proposalsDonutData.totalCount : proposalsKpis.newInquiriesCount + proposalsKpis.activeCount + Math.max(proposalsKpis.cancelledCount, proposalsKpis.cancelledInquiriesCount)})
                    </button>
                    <button
                type="button"
                      onClick={() => {
                        setProposalsDonutView("STATUS");
                        setHoveredProposalSlice(null);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold transition-colors ${
                        proposalsDonutView === "STATUS"
                          ? "btn-raised-primary shadow-xs"
                          : "ink-secondary hover:opacity-90"
                      }`}
                    >
                      Formal Quotes ({proposals.length})
                    </button>
                    <button
                type="button"
                      onClick={() => {
                        setProposalsDonutView("INQUIRIES");
                        setHoveredProposalSlice(null);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold transition-colors ${
                        proposalsDonutView === "INQUIRIES"
                          ? "btn-raised-primary shadow-xs"
                          : "ink-secondary hover:opacity-90"
                      }`}
                    >
                      Inquiries ({inquiries.length})
                    </button>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row items-center justify-center gap-6 py-2">
                  {/* SVG Donut Ring */}
                  <div className="relative w-44 h-44 shrink-0 flex items-center justify-center">
                    {(() => {
                      const r = 38;
                      const circumference = 2 * Math.PI * r;
                      let accumulatedOffset = 0;

                      return (
                        <svg viewBox="0 0 100 100" className="w-44 h-44 transform -rotate-90">
                          <circle
                            cx="50"
                            cy="50"
                            r={r}
                            fill="transparent"
                            stroke={palette.track}
                            strokeWidth="13"
                          />
                          {proposalsDonutData.slices.map((slice) => {
                            const strokeLength = (slice.count / proposalsDonutData.totalCount) * circumference;
                            const strokeGap = circumference - strokeLength;
                            const currentOffset = accumulatedOffset;
                            accumulatedOffset += strokeLength;

                            const isHovered = hoveredProposalSlice === slice.id;

                            return (
                              <circle
                                key={slice.id}
                                cx="50"
                                cy="50"
                                r={r}
                                fill="transparent"
                                stroke={slice.color}
                                strokeWidth={isHovered ? 17 : 13}
                                strokeDasharray={`${strokeLength} ${strokeGap}`}
                                strokeDashoffset={-currentOffset}
                                onMouseEnter={() => setHoveredProposalSlice(slice.id)}
                                onMouseLeave={() => setHoveredProposalSlice(null)}
                                onClick={() => {
                                  const sAny = slice as any;
                                  if (sAny.propStatus) {
                                    setProposalStatusFilter(sAny.propStatus);
                                    setProposalViewSegment("PROPOSALS");
                                  } else if (sAny.inqStatus) {
                                    setInquiryStatusFilter(sAny.inqStatus);
                                    setProposalViewSegment("INQUIRIES");
                                  } else if (sAny.segment) {
                                    setProposalViewSegment(sAny.segment);
                                  }
                                }}
                                className="transition-all duration-300 cursor-pointer"
                                style={{
                                  opacity: hoveredProposalSlice && !isHovered ? 0.45 : 1,
                                }}
                              >
                                <title>{`${slice.label}: ${slice.count} (${slice.pct}%) - Click to filter`}</title>
                              </circle>
                            );
                          })}
                        </svg>
                      );
                    })()}

                    {/* Donut Center Hub Info */}
                    <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none select-none text-center px-4">
                      <span className="text-2xl font-mono font-bold ink-primary tracking-tight">
                        {hoveredProposalSlice
                          ? proposalsDonutData.slices.find((s) => s.id === hoveredProposalSlice)?.count
                          : proposalsDonutData.centerNumber}
                      </span>
                      <span className="text-[9px] uppercase font-bold ink-accent tracking-wider max-w-[85px] leading-tight mt-0.5 line-clamp-2">
                        {hoveredProposalSlice
                          ? proposalsDonutData.slices.find((s) => s.id === hoveredProposalSlice)?.label
                          : proposalsDonutData.centerLabel}
                      </span>
                    </div>
                  </div>

                  {/* Dynamic Legend List */}
                  <div className="flex-1 w-full space-y-1.5 max-h-48 overflow-y-auto pr-1">
                    {proposalsDonutData.slices.map((slice) => {
                      const isHovered = hoveredProposalSlice === slice.id;
                      return (
                        <div
                          key={slice.id}
                          onMouseEnter={() => setHoveredProposalSlice(slice.id)}
                          onMouseLeave={() => setHoveredProposalSlice(null)}
                          onClick={() => {
                            const sAny = slice as any;
                            if (sAny.propStatus) {
                              setProposalStatusFilter(sAny.propStatus);
                              setProposalViewSegment("PROPOSALS");
                            } else if (sAny.inqStatus) {
                              setInquiryStatusFilter(sAny.inqStatus);
                              setProposalViewSegment("INQUIRIES");
                            } else if (sAny.segment) {
                              setProposalViewSegment(sAny.segment);
                            }
                          }}
                          className={`flex items-center justify-between p-1.5 rounded-lg text-xs cursor-pointer transition-all ${
                            isHovered ? "surface-sub ink-primary" : "hover:surface-sub ink-secondary"
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="h-2.5 w-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: slice.color }}
                            />
                            <span className="truncate text-[11px] font-medium">{slice.label}</span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-mono ink-primary text-[11px] font-bold">{slice.count}</span>
                            <span className="text-[10px] ink-muted font-mono">({slice.pct}%)</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Studio Policy & Governance Card (5 cols) */}
              <div className="lg:col-span-5 rounded-2xl surface-card border border-theme p-5 space-y-3.5">
                <div className="border-b border-theme pb-2.5">
                  <h3 className="text-sm font-semibold ink-primary">Studio Commercial Governance</h3>
                  <p className="text-[11px] ink-secondary">Contractual safeguards &amp; offer clock rules</p>
                </div>
                <div className="space-y-2.5 text-xs">
                  <div className="p-2.5 rounded-xl surface-sub border border-theme flex gap-2.5">
                    <span className="ink-accent font-mono font-bold text-xs shrink-0 mt-0.5">01</span>
                    <div>
                      <strong className="ink-primary block text-[11px]">TAV-07 30-Day Price Guarantee</strong>
                      <p className="text-[10px] ink-secondary leading-relaxed">
                        Material quotes, crating fees, and unit prices remain strictly fixed for 30 calendar days from the date of quotation issue.
                      </p>
                    </div>
                  </div>

                  <div className="p-2.5 rounded-xl surface-sub border border-theme flex gap-2.5">
                    <span className="ink-accent font-mono font-bold text-xs shrink-0 mt-0.5">02</span>
                    <div>
                      <strong className="ink-primary block text-[11px]">25% Production Advance Queue</strong>
                      <p className="text-[10px] ink-secondary leading-relaxed">
                        Patron acceptance locks production scheduling upon 25% payment confirmation. The remaining 75% balance is due after QC sign-off.
                      </p>
                    </div>
                  </div>

                  <div className="p-2.5 rounded-xl surface-sub border border-theme flex gap-2.5">
                    <span className="ink-accent font-mono font-bold text-xs shrink-0 mt-0.5">03</span>
                    <div>
                      <strong className="ink-primary block text-[11px]">Revision Clock Preservation (QOT-05)</strong>
                      <p className="text-[10px] ink-secondary leading-relaxed">
                        Scope or item revisions (v2, v3) inherit the original offer's expiry timestamp to prevent indefinite price extensions.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Segment Switcher + Search & Filter Controls */}
            <div className="rounded-2xl surface-card border border-theme p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                {/* Segment Switcher */}
                <div className="flex items-center gap-1 surface-inset p-1 rounded-xl border border-theme">
                  <button
                type="button"
                    onClick={() => setProposalViewSegment("ALL")}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      proposalViewSegment === "ALL"
                        ? "btn-raised-primary shadow-xs"
                        : "ink-secondary hover:opacity-90"
                    }`}
                  >
                    All Records ({proposals.length + inquiries.length})
                  </button>
                  <button
                type="button"
                    onClick={() => setProposalViewSegment("PROPOSALS")}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      proposalViewSegment === "PROPOSALS"
                        ? "btn-raised-primary shadow-xs"
                        : "ink-secondary hover:opacity-90"
                    }`}
                  >
                    30-Day Formal Quotations ({proposals.length})
                  </button>
                  <button
                type="button"
                    onClick={() => setProposalViewSegment("INQUIRIES")}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      proposalViewSegment === "INQUIRIES"
                        ? "btn-raised-primary shadow-xs"
                        : "ink-secondary hover:opacity-90"
                    }`}
                  >
                    Trade &amp; Bulk Inquiries ({inquiries.length})
                  </button>
                </div>

                {/* Search Input */}
                <div className="relative min-w-[260px] flex-1 max-w-md">
                  <input
                  aria-label="Search client, studio, quote #, inquiry #, PIN..."
                  name="tav_search_client_studio_quote_i_20"
                  id="tav-search-client-studio-quote-i-20"
                    type="text"
                    placeholder="Search client, studio, quote #, inquiry #, PIN..."
                    value={proposalSearchQuery}
                    onChange={(e) => setProposalSearchQuery(e.target.value)}
                    className="input-theme w-full rounded-xl border px-3.5 py-1.5 text-xs"
                  />
                  {proposalSearchQuery && (
                    <button
                type="button"
                      onClick={() => setProposalSearchQuery("")}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs ink-secondary hover:opacity-90"
                    >
                      ✕
                    </button>
                  )}
                </div>
              </div>

              {/* Status Filter Pills */}
              <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-theme text-xs">
                {(proposalViewSegment === "ALL" || proposalViewSegment === "PROPOSALS") && (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[10px] uppercase font-bold ink-muted tracking-wider mr-1">Quote Filter:</span>
                    {(["ALL", "ACTIVE", "ACCEPTED", "CANCELLED", "EXPIRED"] as const).map((st) => (
                      <button
                type="button"
                        key={st}
                        onClick={() => setProposalStatusFilter(st)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                          proposalStatusFilter === st
                            ? "btn-raised-primary shadow-xs"
                            : "surface-inset ink-secondary hover:opacity-90 border border-theme"
                        }`}
                      >
                        {st === "ALL"
                          ? `All (${proposals.length})`
                          : st === "ACTIVE"
                          ? `Active (${proposalsKpis.activeCount})`
                          : st === "ACCEPTED"
                          ? `Accepted (${proposalsKpis.activeAcceptedCount})`
                          : st === "CANCELLED"
                          ? `Cancelled (${proposalsKpis.cancelledCount})`
                          : `Expired (${proposalsKpis.expiredCount})`}
                      </button>
                    ))}
                  </div>
                )}

                {(proposalViewSegment === "ALL" || proposalViewSegment === "INQUIRIES") && (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[10px] uppercase font-bold ink-muted tracking-wider mr-1">Inquiry Filter:</span>
                    {(["ALL", "NEW", "QUOTE_ISSUED", "ORDER_CONFIRMED", "ORDER_CANCELLED"] as const).map((st) => (
                      <button
                type="button"
                        key={st}
                        onClick={() => setInquiryStatusFilter(st)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                          inquiryStatusFilter === st
                            ? "btn-raised-primary shadow-xs"
                            : "surface-inset ink-secondary hover:opacity-90 border border-theme"
                        }`}
                      >
                        {st === "ALL"
                          ? `All (${inquiries.length})`
                          : st === "NEW"
                          ? `New Briefs (${proposalsKpis.newInquiriesCount})`
                          : st === "QUOTE_ISSUED"
                          ? `Quote Issued (${proposalsKpis.quoteIssuedInquiriesCount})`
                          : st === "ORDER_CONFIRMED"
                          ? `Converted (${proposalsKpis.convertedInquiriesCount})`
                          : `Cancelled (${proposalsKpis.cancelledInquiriesCount})`}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Section 1: Active 30-Day Quotations */}
            {(proposalViewSegment === "ALL" || proposalViewSegment === "PROPOSALS") && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold ink-primary flex items-center gap-2">
                    <span>Formal 30-Day Locked Proposals ({filteredProposals.length})</span>
                    <span className="text-[10px] ink-accent font-normal">TAV-07 Independent Clock</span>
                  </h3>
                </div>

                {filteredProposals.length === 0 ? (
                  <div className="p-8 rounded-2xl surface-card border border-theme text-center text-xs ink-secondary">
                    No formal proposals match the active filters or search query.
                  </div>
                ) : (
                  <div className="rounded-2xl border border-theme surface-card overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="surface-sub border-b border-theme text-[11px] uppercase tracking-wider ink-secondary">
                          <tr>
                            <th className="py-3 px-4">Quote Number</th>
                            <th className="py-3 px-4">Client &amp; Destination</th>
                            <th className="py-3 px-4">Quoted Amount</th>
                            <th className="py-3 px-4">25% Advance</th>
                            <th className="py-3 px-4">Status &amp; Clock</th>
                            <th className="py-3 px-4 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-theme">
                          {filteredProposals.map((p) => {
                            const latestVer = p.versions?.[0];
                            const amount = latestVer ? Number(latestVer.quotedAmount) : 0;
                            const advance = latestVer ? Number(latestVer.advanceRequired) : 0;
                            const isCancelled =
                              p.status === "SUPERSEDED" ||
                              p.linkedOrderStatus === "CANCELLED" ||
                              p.linkedOrderStatus === "REFUNDED";
                            const isAccepted = p.status === "ACCEPTED" && !isCancelled;
                            const expiresMs = p.expiresAt ? new Date(p.expiresAt).getTime() : 0;
                            const isExpired = p.status === "EXPIRED" || (!isAccepted && !isCancelled && expiresMs > 0 && expiresMs < Date.now());
                            const daysLeft = expiresMs > 0 ? Math.ceil((expiresMs - Date.now()) / (1000 * 60 * 60 * 24)) : null;

                            return (
                              <tr key={p.id} className="hover:surface-sub transition-colors">
                                <td className="py-4 px-4 font-mono font-bold ink-primary">
                                  <div className="flex items-center gap-1.5">
                                    <span>{p.quoteNumber}</span>
                                    <span className="px-1.5 py-0.2 rounded text-[9px] font-mono surface-sub ink-secondary">
                                      v{latestVer?.versionNumber || 1}
                                    </span>
                                  </div>
                                  {p.versions && p.versions.length > 1 && (
                                    <span className="block text-[10px] font-sans ink-accent mt-0.5">
                                      {p.versions.length} revisions on record
                                    </span>
                                  )}
                                </td>
                                <td className="py-4 px-4 ink-primary">
                                  <span className="font-medium">{p.customerName}</span>
                                  <span className="block text-[10px] ink-secondary">
                                    {p.customerEmail} · PIN {p.deliveryPincode}
                                  </span>
                                </td>
                                <td className="py-4 px-4 font-semibold ink-primary font-mono">{formatPrice(amount)}</td>
                                <td className="py-4 px-4 font-semibold ink-accent font-mono">{formatPrice(advance)}</td>
                                <td className="py-4 px-4">
                                  <span
                                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold border ${
                                      isCancelled
                                        ? "badge-danger border-rose-800"
                                        : isAccepted
                                        ? "badge-success border-emerald-800"
                                        : isExpired
                                        ? "badge-danger border-rose-800"
                                        : daysLeft !== null && daysLeft <= 7
                                        ? "badge-warning border-amber-800"
                                        : "badge-warning border-amber-700"
                                    }`}
                                  >
                                    {isCancelled
                                      ? "Order Cancelled & Refunded"
                                      : isAccepted
                                      ? "Accepted & Order Active"
                                      : isExpired
                                      ? "Offer Expired"
                                      : daysLeft !== null
                                      ? daysLeft <= 1
                                        ? "Expires Today"
                                        : `Active (${daysLeft}d left)`
                                      : "30-Day Offer Active"}
                                  </span>

                                  {(p.linkedOrderNumber || p.linkedOrderId) && (
                                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                      <button
                type="button"
                                        onClick={() => {
                                          const found = orders.find(
                                            (o) =>
                                              (p.linkedOrderNumber && o.orderNumber === p.linkedOrderNumber) ||
                                              (p.linkedOrderId && o.id === p.linkedOrderId)
                                          );
                                          if (found) {
                                            setSelectedOrder(found);
                                            navigateTo("CONSIGNMENTS", "ORDERS");
                                          }
                                        }}
                                        className="text-[10px] font-mono font-semibold ink-success hover:underline"
                                        title="Inspect converted order"
                                      >
                                        Order: {p.linkedOrderNumber || `${p.linkedOrderId?.slice(0, 12)}...`} ↗
                                      </button>
                                      {p.linkedOrderStatus && (
                                        <span
                                          className={`px-1.5 py-0.2 rounded text-[9px] font-semibold border ${
                                            p.linkedOrderStatus === "CANCELLED" || p.linkedOrderStatus === "REFUNDED"
                                              ? "badge-danger border-rose-800"
                                              : "badge-success border-emerald-800"
                                          }`}
                                        >
                                          {p.linkedOrderStatus === "CANCELLED" ? "CANCELLED & REFUNDED" : p.linkedOrderStatus}
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </td>
                                <td className="py-4 px-4 text-right space-x-1.5 whitespace-nowrap">
                                  <button
                type="button"
                                    onClick={() => handleCopyQuoteLink(p.quoteNumber)}
                                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-all border ${
                                      copiedQuoteNumber === p.quoteNumber
                                        ? "bg-emerald-900/50 border-emerald-600 ink-success"
                                        : "surface-inset border-theme ink-secondary hover:opacity-90 hover:border-theme"
                                    }`}
                                    title="Copy public quotation link"
                                  >
                                    {copiedQuoteNumber === p.quoteNumber ? "✓ Copied" : "Copy Link"}
                                  </button>

                                  <button
                type="button"
                                    onClick={() => setSelectedProposal(p)}
                                    className="px-2.5 py-1.5 rounded-lg surface-sub text-xs font-semibold ink-accent surface-row-hover"
                                    title="Inspect itemized line items and specifications"
                                  >
                                    Inspect Specs
                                  </button>

                                  {!isAccepted && !isExpired && canCreateQuote && (
                                    <button
                type="button"
                                      onClick={() => handleOpenRevisionModal(p)}
                                      className="px-2.5 py-1.5 rounded-lg btn-raised-primary shadow-xs font-semibold text-xs transition-colors"
                                      title="Issue revision vN+1 (preserves 30-day clock)"
                                    >
                                      + Rev (v{(latestVer?.versionNumber || 1) + 1})
                                    </button>
                                  )}

                                  <a
                                    href={getStorefrontUrl(`/quote/${p.quoteNumber}`)}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="px-2.5 py-1.5 rounded-lg surface-sub text-xs font-semibold ink-secondary hover:opacity-90 border border-theme"
                                  >
                                    View ↗
                                  </a>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* SECTION 2: Incoming Bulk & Architectural Inquiries */}
            {(proposalViewSegment === "ALL" || proposalViewSegment === "INQUIRIES") && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold ink-primary">
                    Incoming Commercial &amp; Bulk Inquiries ({filteredInquiries.length})
                  </h3>
                </div>

                {filteredInquiries.length === 0 ? (
                  <div className="p-8 rounded-2xl surface-card border border-theme text-center text-xs ink-secondary">
                    No architectural inquiries match the active filters or search query.
                  </div>
                ) : (
                  <div className="rounded-2xl border border-theme surface-card overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="surface-sub border-b border-theme text-[11px] uppercase tracking-wider ink-secondary">
                          <tr>
                            <th className="py-3 px-4">Inquiry Ref</th>
                            <th className="py-3 px-4">Client / Studio</th>
                            <th className="py-3 px-4">Requested Editions</th>
                            <th className="py-3 px-4">Units</th>
                            <th className="py-3 px-4">Destination</th>
                            <th className="py-3 px-4">Status</th>
                            <th className="py-3 px-4 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-theme">
                          {filteredInquiries.map((inq) => (
                            <tr key={inq.id} className="hover:surface-sub transition-colors">
                              <td className="py-4 px-4 font-mono font-bold ink-primary">
                                {inq.inquiryNumber || inq.id}
                                {inq.quoteNumber && (
                                  <div className="mt-1">
                                    <button
                type="button"
                                      onClick={() => {
                                        const matched = proposals.find((p) => p.quoteNumber === inq.quoteNumber);
                                        if (matched) setSelectedProposal(matched);
                                      }}
                                      className="inline-block px-1.5 py-0.5 rounded text-[9px] font-mono ink-warning bg-amber-950/80 border border-amber-800 hover:bg-amber-900"
                                    >
                                      Quote: {inq.quoteNumber} ↗
                                    </button>
                                  </div>
                                )}
                                {inq.orderNumber && (
                                  <div className="mt-1 flex flex-wrap items-center gap-1">
                                    <button
                type="button"
                                      onClick={() => {
                                        const found = orders.find(
                                          (o) => o.orderNumber === inq.orderNumber || (inq.orderId && o.id === inq.orderId)
                                        );
                                        if (found) {
                                          setSelectedOrder(found);
                                          navigateTo("CONSIGNMENTS", "ORDERS");
                                        }
                                      }}
                                      className="inline-block px-1.5 py-0.5 rounded text-[9px] font-mono ink-success badge-success px-2 py-0.5 rounded hover:underline"
                                      title="Inspect converted order"
                                    >
                                      Order: {inq.orderNumber} ↗
                                    </button>
                                    {inq.orderStatus && (
                                      <span
                                        className={`px-1.5 py-0.2 rounded text-[9px] font-semibold border ${
                                          inq.orderStatus === "CANCELLED" || inq.orderStatus === "REFUNDED"
                                            ? "badge-danger border-rose-800"
                                            : "badge-success border-emerald-800"
                                        }`}
                                      >
                                        {inq.orderStatus === "CANCELLED" ? "CANCELLED" : inq.orderStatus}
                                      </span>
                                    )}
                                  </div>
                                )}
                              </td>
                              <td className="py-4 px-4 ink-primary">
                                <span className="font-medium">{inq.clientName}</span>
                                <span className="block text-[10px] ink-accent">{inq.practiceOrStudio || "Private Patron"}</span>
                                <span className="block text-[10px] ink-secondary">{inq.email}</span>
                              </td>
                              <td className="py-4 px-4 ink-primary max-w-xs truncate" title={inq.requestedEditions}>
                                {inq.requestedEditions}
                              </td>
                              <td className="py-4 px-4 font-bold ink-primary font-mono">{inq.quantityUnits}</td>
                              <td className="py-4 px-4 ink-secondary">
                                {inq.destinationCity} (PIN {inq.destinationPincode})
                              </td>
                              <td className="py-4 px-4">
                                <span
                                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold border ${
                                    inq.status === "ORDER_CANCELLED"
                                      ? "badge-danger border-rose-800"
                                      : inq.status === "ORDER_CONFIRMED"
                                      ? "badge-success border-emerald-800"
                                      : inq.status === "QUOTE_ISSUED"
                                      ? "badge-info"
                                      : inq.status === "NEW"
                                      ? "badge-warning"
                                      : "surface-sub ink-secondary border border-theme"
                                  }`}
                                >
                                  {inq.status === "ORDER_CANCELLED"
                                    ? "Order Cancelled & Refunded"
                                    : inq.status === "ORDER_CONFIRMED"
                                    ? "Converted to Order"
                                    : inq.status === "QUOTE_ISSUED"
                                    ? "Proposal Issued"
                                    : inq.status === "NEW"
                                    ? "New Inquiry"
                                    : inq.status}
                                </span>
                              </td>
                              <td className="py-4 px-4 text-right space-x-1.5 whitespace-nowrap">
                                <button
                type="button"
                                  onClick={() => setSelectedInquiry(inq)}
                                  className="px-2.5 py-1.5 rounded-lg surface-sub text-xs font-semibold ink-accent surface-row-hover"
                                  title="Inspect client brief and architectural specifications"
                                >
                                  Inspect Brief
                                </button>

                                {canCreateQuote && (
                                  <button
                type="button"
                                    onClick={() => handleOpenProposalFromInquiry(inq)}
                                    className="px-3 py-1.5 rounded-lg btn-raised-primary shadow-xs font-semibold text-xs transition-colors"
                                  >
                                    Issue 30-Day Proposal →
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* TAB 7: CATALOGUE & PRODUCT REVIEW */}
        {activeTab === "CATALOGUE_INVENTORY" && catalogueSubTab === "CATALOGUE" && (
          <div className="space-y-6">
            {/* Header with Title and Global Actions */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-theme pb-4 gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-semibold ink-primary">Catalogue Editions &amp; Live Inventory</h2>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold surface-sub ink-accent border border-theme">
                    Markdown Source of Truth (TAV-02)
                  </span>
                </div>
                <p className="text-xs ink-secondary mt-0.5">
                  Dual-mode portfolio management (Ready Stock vs Made to Order), live variant matrices, wholesale stock valuation, and Markdown architecture synchronization.
                </p>
              </div>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => syncBackendData()}
                  className="px-3.5 py-1.5 rounded-xl surface-card border border-theme hover:border-theme-strong text-xs font-semibold ink-primary hover:surface-sub transition-colors flex items-center gap-1.5 shadow-2xs"
                >
                  <svg className="w-3.5 h-3.5 ink-accent" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                  </svg>
                  Sync Catalogue
                </button>
                <button
                  type="button"
                  onClick={() => setIsImportModalOpen(true)}
                  className="px-3.5 py-1.5 rounded-xl badge-warm border border-theme-strong/30 text-xs font-semibold ink-accent hover:ink-accent transition-colors flex items-center gap-1.5 shadow-2xs"
                >
                  <span>📝</span>
                  <span>Import / Sync Markdown</span>
                </button>
              </div>
            </div>

            {/* 4 Top Metric Pulse Cards */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {/* Card 1: Catalogue Editions */}
              <div
                className={`p-4 rounded-2xl surface-card border transition-all shadow-xs ${
                  catalogueModeFilter === "ALL" && catalogueCategoryFilter === "ALL" && catalogueStatusFilter === "ALL"
                    ? "border-theme-strong ring-1 ring-1 ring-current/25"
                    : "border-theme"
                }`}
              >
                <div
                  onClick={() => {
                    setCatalogueModeFilter("ALL");
                    setCatalogueCategoryFilter("ALL");
                    setCatalogueStatusFilter("ALL");
                  }}
                  className="cursor-pointer group"
                  title="Click to reset filters and view all works"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] uppercase font-bold ink-secondary tracking-wider block group-hover:ink-accent">Catalogue Editions</span>
                    <span className="text-[10px] font-mono font-bold ink-accent">
                      {catalogueKpis.totalEditions} Total
                    </span>
                  </div>
                  <div className="flex items-baseline gap-2 mt-1">
                    <span className="text-2xl font-mono font-bold ink-primary">
                      {catalogueKpis.publishedCount}
                    </span>
                    <span className="text-xs ink-success font-semibold">Live Published</span>
                    {catalogueKpis.draftCount > 0 && (
                      <span className="text-xs ink-warning font-semibold font-mono">
                        · {catalogueKpis.draftCount} Draft
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 mt-2 border-t border-theme pt-2">
                  <button
                    type="button"
                    onClick={() => setCatalogueStatusFilter(catalogueStatusFilter === "PUBLISHED" ? "ALL" : "PUBLISHED")}
                    className={`flex-1 py-1 px-1.5 rounded-lg text-[10px] font-semibold text-center transition-all cursor-pointer ${
                      catalogueStatusFilter === "PUBLISHED"
                        ? "badge-success  shadow-2xs font-bold"
                        : "surface-inset ink-secondary hover:bg-emerald-500/10 border-transparent"
                    }`}
                  >
                    ● {catalogueKpis.publishedCount} Live
                  </button>
                  <button
                    type="button"
                    onClick={() => setCatalogueStatusFilter(catalogueStatusFilter === "DRAFT" ? "ALL" : "DRAFT")}
                    className={`flex-1 py-1 px-1.5 rounded-lg text-[10px] font-semibold text-center transition-all cursor-pointer ${
                      catalogueStatusFilter === "DRAFT"
                        ? "badge-warning  shadow-2xs font-bold"
                        : "surface-inset ink-secondary hover:badge-warning  border border-transparent"
                    }`}
                  >
                    ● {catalogueKpis.draftCount} Draft
                  </button>
                </div>
              </div>

              {/* Card 2: Configured Variants */}
              <div className="p-4 rounded-2xl surface-card border border-theme shadow-xs">
                <span className="text-[10px] uppercase font-bold ink-secondary tracking-wider block">Configured Variants</span>
                <span className="text-2xl font-mono font-bold text-sky-700 mt-1 block">
                  {catalogueKpis.totalVariants}
                </span>
                <div className="text-[11px] ink-secondary mt-0.5 flex items-center justify-between">
                  <span>Across {catalogueKpis.totalEditions} Works</span>
                  <span className="ink-accent font-medium">Finishes &amp; Sizes</span>
                </div>
              </div>

              {/* Card 3: Ready-Stock Warehouse Ledger */}
              <div
                onClick={() => setCatalogueModeFilter(catalogueModeFilter === "READY_STOCK" ? "ALL" : "READY_STOCK")}
                className={`p-4 rounded-2xl surface-card border transition-all cursor-pointer shadow-xs ${
                  catalogueModeFilter === "READY_STOCK"
                    ? "border-emerald-600 ring-1 ring-emerald-600"
                    : "border-theme hover:border-theme"
                }`}
                title={catalogueModeFilter === "READY_STOCK" ? "Click to clear Ready Stock filter" : "Click to filter to Ready Stock"}
              >
                <span className="text-[10px] uppercase font-bold ink-secondary tracking-wider block">Ready-Stock Warehouse</span>
                <span className="text-2xl font-mono font-bold ink-success mt-1 block">
                  {catalogueKpis.totalAvailableStock} Units
                </span>
                <div className="text-[11px] ink-secondary mt-0.5 flex items-center justify-between">
                  <span className="font-mono">{formatPrice(catalogueKpis.readyStockValuation)}</span>
                  <span className="ink-success font-semibold">Available</span>
                </div>
              </div>

              {/* Card 4: Price Band Spectrum */}
              <div className="p-4 rounded-2xl surface-card border border-theme shadow-xs">
                <span className="text-[10px] uppercase font-bold ink-secondary tracking-wider block">Price Band Spectrum</span>
                <span className="text-lg font-mono font-bold ink-primary mt-1.5 block truncate">
                  {formatPrice(catalogueKpis.minPrice)} – {formatPrice(catalogueKpis.maxPrice)}
                </span>
                <div className="text-[11px] ink-secondary mt-0.5 flex items-center justify-between">
                  <span>5 Studio Collections</span>
                  <span className="ink-accent font-medium">Architectural Range</span>
                </div>
              </div>
            </div>

            {/* Interactive SVG Donut & Studio Catalogue Governance Card */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Donut Visual Box */}
              <div className="p-5 rounded-2xl surface-card border border-theme shadow-xs space-y-4">
                <div className="flex items-center justify-between border-b border-theme pb-3">
                  <div>
                    <h3 className="text-xs uppercase font-bold ink-accent tracking-wider">
                      {catalogueDonutData.title}
                    </h3>
                    <p className="text-[11px] ink-secondary mt-0.5">
                      {catalogueDonutView === "MODE"
                        ? "Interactive breakdown by commercial fulfillment mode"
                        : catalogueDonutView === "STATUS"
                        ? "Publication readiness and draft status breakdown"
                        : "Distribution across curated architectural collections"}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 surface-sub p-1 rounded-xl border border-theme">
                    <button
                      type="button"
                      onClick={() => {
                        setCatalogueDonutView("MODE");
                        setHoveredCatalogueSlice(null);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold transition-colors ${
                        catalogueDonutView === "MODE"
                          ? "surface-card ink-primary shadow-2xs font-bold"
                          : "ink-secondary hover:opacity-90"
                      }`}
                    >
                      Modes ({catalogueKpis.totalEditions})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCatalogueDonutView("STATUS");
                        setHoveredCatalogueSlice(null);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold transition-colors ${
                        catalogueDonutView === "STATUS"
                          ? "surface-card ink-primary shadow-2xs font-bold"
                          : "ink-secondary hover:opacity-90"
                      }`}
                    >
                      Status ({catalogueKpis.totalEditions})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCatalogueDonutView("CATEGORY");
                        setHoveredCatalogueSlice(null);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold transition-colors ${
                        catalogueDonutView === "CATEGORY"
                          ? "surface-card ink-primary shadow-2xs font-bold"
                          : "ink-secondary hover:opacity-90"
                      }`}
                    >
                      Collections ({catalogueKpis.totalEditions})
                    </button>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row items-center justify-around gap-6 py-2">
                  {/* SVG Donut Visual */}
                  <div className="relative w-44 h-44 shrink-0 flex items-center justify-center">
                    {(() => {
                      const r = 38;
                      const c = 2 * Math.PI * r;
                      let accumulatedPct = 0;
                      return (
                        <svg className="w-full h-full -rotate-90 transform" viewBox="0 0 100 100">
                          <circle
                            cx="50"
                            cy="50"
                            r={r}
                            fill="transparent"
                            stroke={palette.track}
                            strokeWidth="13"
                          />
                          {catalogueDonutData.slices.map((slice) => {
                            const strokeLength = (slice.pct / 100) * c;
                            const strokeGap = c - strokeLength;
                            const currentOffset = (accumulatedPct / 100) * c;
                            accumulatedPct += slice.pct;
                            const isHovered = hoveredCatalogueSlice === slice.id;
                            const isSliceActive =
                              (catalogueDonutView === "STATUS" && 'statusFilter' in slice && catalogueStatusFilter === slice.statusFilter) ||
                              (catalogueDonutView === "MODE" && slice.filterKey && catalogueModeFilter === slice.filterKey) ||
                              (catalogueDonutView === "CATEGORY" && 'categoryName' in slice && catalogueCategoryFilter === slice.categoryName);

                            return (
                              <circle
                                key={slice.id}
                                cx="50"
                                cy="50"
                                r={r}
                                fill="transparent"
                                stroke={slice.color}
                                strokeWidth={isSliceActive ? 18 : isHovered ? 16 : 13}
                                strokeDasharray={`${strokeLength} ${strokeGap}`}
                                strokeDashoffset={-currentOffset}
                                onMouseEnter={() => setHoveredCatalogueSlice(slice.id)}
                                onMouseLeave={() => setHoveredCatalogueSlice(null)}
                                onClick={() => {
                                  if ('statusFilter' in slice && slice.statusFilter) {
                                    setCatalogueStatusFilter((prev) => prev === slice.statusFilter ? "ALL" : slice.statusFilter as "PUBLISHED" | "DRAFT");
                                  } else if (slice.filterKey && slice.filterKey !== "ALL") {
                                    setCatalogueModeFilter((prev) => prev === slice.filterKey ? "ALL" : slice.filterKey);
                                  } else if ('categoryName' in slice && slice.categoryName) {
                                    setCatalogueCategoryFilter((prev) => prev === slice.categoryName ? "ALL" : slice.categoryName as string);
                                  }
                                }}
                                className="transition-all duration-300 cursor-pointer"
                                style={{
                                  opacity: isSliceActive ? 1 : (hoveredCatalogueSlice && !isHovered) ? 0.35 : 0.85,
                                }}
                              >
                                <title>{`${slice.label}: ${slice.count} (${slice.pct}%) - Click to ${isSliceActive ? "clear filter" : "filter"}`}</title>
                              </circle>
                            );
                          })}
                        </svg>
                      );
                    })()}

                    {/* Donut Center Hub Info */}
                    <div
                      onClick={() => {
                        setCatalogueStatusFilter("ALL");
                        setCatalogueModeFilter("ALL");
                        setCatalogueCategoryFilter("ALL");
                      }}
                      className={`absolute inset-0 flex flex-col items-center justify-center select-none text-center px-4 rounded-full transition-all ${
                        (catalogueStatusFilter !== "ALL" || catalogueModeFilter !== "ALL" || catalogueCategoryFilter !== "ALL")
                          ? "cursor-pointer surface-row-hover "
                          : "pointer-events-none"
                      }`}
                      title={
                        (catalogueStatusFilter !== "ALL" || catalogueModeFilter !== "ALL" || catalogueCategoryFilter !== "ALL")
                          ? "Click to reset chart filters"
                          : undefined
                      }
                    >
                      <span className="text-2xl font-mono font-bold ink-primary tracking-tight">
                        {hoveredCatalogueSlice
                          ? catalogueDonutData.slices.find((s) => s.id === hoveredCatalogueSlice)?.count
                          : (catalogueStatusFilter !== "ALL" || catalogueModeFilter !== "ALL" || catalogueCategoryFilter !== "ALL")
                          ? filteredCatalogue.length
                          : catalogueDonutData.centerNumber}
                      </span>
                      <span className="text-[9px] uppercase font-bold ink-accent tracking-wider max-w-[85px] leading-tight mt-0.5 line-clamp-2">
                        {hoveredCatalogueSlice
                          ? catalogueDonutData.slices.find((s) => s.id === hoveredCatalogueSlice)?.label
                          : (catalogueStatusFilter !== "ALL" || catalogueModeFilter !== "ALL" || catalogueCategoryFilter !== "ALL")
                          ? "Active (Reset ✕)"
                          : catalogueDonutData.centerLabel}
                      </span>
                    </div>
                  </div>

                  {/* Dynamic Legend List */}
                  <div className="flex-1 w-full space-y-1.5 max-h-48 overflow-y-auto pr-1">
                    {catalogueDonutData.slices.map((slice) => {
                      const isHovered = hoveredCatalogueSlice === slice.id;
                      const isSliceActive =
                        (catalogueDonutView === "STATUS" && 'statusFilter' in slice && catalogueStatusFilter === slice.statusFilter) ||
                        (catalogueDonutView === "MODE" && slice.filterKey && catalogueModeFilter === slice.filterKey) ||
                        (catalogueDonutView === "CATEGORY" && 'categoryName' in slice && catalogueCategoryFilter === slice.categoryName);

                      return (
                        <div
                          key={slice.id}
                          onMouseEnter={() => setHoveredCatalogueSlice(slice.id)}
                          onMouseLeave={() => setHoveredCatalogueSlice(null)}
                          onClick={() => {
                            if ('statusFilter' in slice && slice.statusFilter) {
                              setCatalogueStatusFilter((prev) => prev === slice.statusFilter ? "ALL" : slice.statusFilter as "PUBLISHED" | "DRAFT");
                            } else if (slice.filterKey && slice.filterKey !== "ALL") {
                              setCatalogueModeFilter((prev) => prev === slice.filterKey ? "ALL" : slice.filterKey);
                            } else if ('categoryName' in slice && slice.categoryName) {
                              setCatalogueCategoryFilter((prev) => prev === slice.categoryName ? "ALL" : slice.categoryName as string);
                            }
                          }}
                          className={`flex items-center justify-between p-1.5 rounded-lg text-xs cursor-pointer transition-all ${
                            isSliceActive
                              ? "surface-card ink-primary font-bold shadow-xs border border-theme-strong"
                              : isHovered
                              ? "surface-sub  ink-primary"
                              : "surface-row-hover ink-secondary"
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="h-2.5 w-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: slice.color }}
                            />
                            <span className="truncate text-[11px] font-medium">{slice.label}</span>
                            {isSliceActive && (
                              <span className="text-[9px] px-1 py-0.2 rounded badge-success font-bold shrink-0">
                                ✓ Active
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0 font-mono text-[11px]">
                            <span className="font-bold ink-primary">{slice.count}</span>
                            <span className="ink-secondary text-[10px]">({slice.pct}%)</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Tavistra Studio Catalogue Architecture (TAV-02 & TAV-05) */}
              <div className="p-5 rounded-2xl surface-card border border-theme shadow-xs space-y-3.5 flex flex-col justify-between">
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full badge-warm animate-pulse" />
                    <h3 className="text-xs uppercase font-bold ink-accent tracking-wider">
                      Studio Catalogue Architecture (TAV-02 &amp; TAV-05)
                    </h3>
                  </div>
                  <p className="text-xs ink-secondary">
                    Products and edition variants are governed by Markdown architectural specifications mirrored directly to PostgreSQL.
                  </p>
                </div>

                <div className="space-y-2.5 text-xs ink-secondary">
                  <div className="p-2.5 rounded-xl surface-inset border border-theme flex items-start gap-2.5">
                    <span className="ink-accent font-bold shrink-0">📄</span>
                    <div>
                      <strong className="ink-primary block font-semibold">Markdown Source-of-Truth:</strong>
                      <span>
                        Product copy, materials, and dimension specs live in <code className="ink-accent">docs/products/{`{slug}`}/{`{slug}`}.md</code>, automatically indexed into live commerce search.
                      </span>
                    </div>
                  </div>

                  <div className="p-2.5 rounded-xl surface-inset border border-theme flex items-start gap-2.5 text-xs ink-secondary">
                    <span className="ink-success font-bold shrink-0">📦</span>
                    <div>
                      <strong className="ink-primary block font-semibold">Dual-Mode Inventory Ledger:</strong>
                      <span>
                        Ready Stock pieces utilize atomic inventory reservations with strict zero-overselling gates, while Made-to-Order pieces feed directly into the 7-day Workshop Grace queue.
                      </span>
                    </div>
                  </div>

                  <div className="p-2.5 rounded-xl surface-inset border border-theme flex items-start gap-2.5 text-xs ink-secondary">
                    <span className="ink-info font-bold shrink-0">✨</span>
                    <div>
                      <strong className="ink-primary block font-semibold">Variant &amp; SKU-Specific Granularity:</strong>
                      <span>
                        Every finish option (Obsidian, Brushed Brass, Sand Stone, Gunmetal) has a distinct SKU, finish title, weight, and dedicated inventory ledger.
                      </span>
                    </div>
                  </div>
                </div>

                <div className="pt-1 flex items-center justify-between text-[11px] ink-secondary border-t border-theme">
                  <span>Total Works: {catalogueKpis.totalEditions}</span>
                  <span>Configured Variants: {catalogueKpis.totalVariants}</span>
                </div>
              </div>
            </div>

            {/* Filter and Search Action Controls */}
            <div className="space-y-3 pt-1">
              <div className="flex flex-col 2xl:flex-row items-stretch 2xl:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  {/* Segmented Mode Control Bar */}
                  <div className="inline-flex items-center gap-1 p-1 rounded-xl surface-sub border border-theme-strong shadow-2xs">
                    {[
                      { id: "ALL" as const, label: "All Works", count: catalogueKpis.totalEditions, dotColor: "surface-sub " },
                      { id: "READY_STOCK" as const, label: "Ready Stock", count: catalogueKpis.readyStockCount, dotColor: "bg-emerald-500" },
                      { id: "MADE_TO_ORDER" as const, label: "Made to Order", count: catalogueKpis.mtoCount, dotColor: "bg-amber-400" },
                      { id: "QUOTE_ONLY" as const, label: "Bespoke Quote", count: catalogueKpis.quoteOnlyCount, dotColor: "bg-purple-500" },
                    ].map((tab) => {
                      const isActive = catalogueModeFilter === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setCatalogueModeFilter((prev) => prev === tab.id && tab.id !== "ALL" ? "ALL" : tab.id)}
                          className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs transition-all cursor-pointer ${
                            isActive
                              ? "surface-card ink-primary shadow-sm font-semibold border border-theme "
                              : "ink-secondary hover:opacity-90  surface-row-hover  font-medium border border-transparent"
                          }`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${tab.dotColor}`} />
                          <span>{tab.label}</span>
                          <span
                            className={`font-mono text-[10px] px-1.5 py-0.5 rounded-md ${
                              isActive
                                ? "surface-sub ink-primary font-bold"
                                : "ink-secondary"
                            }`}
                          >
                            {tab.count}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Segmented Publication Status Bar */}
                  <div className="inline-flex items-center gap-1 p-1 rounded-xl surface-sub border border-theme-strong shadow-2xs">
                    {[
                      { id: "ALL" as const, label: "All Status", count: catalogueStatusCounts.all, dotColor: "surface-sub" },
                      { id: "PUBLISHED" as const, label: "Live Published", count: catalogueStatusCounts.published, dotColor: "bg-emerald-500" },
                      { id: "DRAFT" as const, label: "Drafts", count: catalogueStatusCounts.draft, dotColor: "bg-amber-400" },
                    ].map((tab) => {
                      const isActive = catalogueStatusFilter === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setCatalogueStatusFilter((prev) => prev === tab.id && tab.id !== "ALL" ? "ALL" : tab.id)}
                          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs transition-all cursor-pointer ${
                            isActive
                              ? "surface-card ink-primary shadow-sm font-semibold border border-theme "
                              : "ink-secondary hover:opacity-90  surface-row-hover  font-medium border border-transparent"
                          }`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${tab.dotColor}`} />
                          <span>{tab.label}</span>
                          <span
                            className={`font-mono text-[10px] px-1.5 py-0.5 rounded-md ${
                              isActive
                                ? "surface-sub ink-primary font-bold"
                                : "ink-secondary"
                            }`}
                          >
                            {tab.count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Search & Category Filter */}
                <div className="flex items-center gap-2 flex-1 2xl:max-w-md justify-end">
                  <div className="relative flex-1">
                    <input
                  aria-label="Search works by title, SKU, finish..."
                  name="tav_search_works_by_title_sku_fi_21"
                  id="tav-search-works-by-title-sku-fi-21"
                      type="text"
                      placeholder="Search works by title, SKU, finish..."
                      value={catalogueSearchQuery}
                      onChange={(e) => setCatalogueSearchQuery(e.target.value)}
                      className="input-theme w-full rounded-xl border pl-9 pr-8 py-1.5 text-xs"
                    />
                    <svg
                      className="w-3.5 h-3.5 ink-secondary absolute left-3 top-2.5"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                    </svg>
                    {catalogueSearchQuery && (
                      <button
                        type="button"
                        onClick={() => setCatalogueSearchQuery("")}
                        className="absolute right-2.5 top-2 ink-secondary hover:opacity-90 text-xs"
                      >
                        ✕
                      </button>
                    )}
                  </div>

                  <div className="shrink-0">
                    <select
                  aria-label="catalogueCategoryFilter"
                  name="tav_cataloguecategoryfilter_22"
                  id="tav-cataloguecategoryfilter-22"
                      value={catalogueCategoryFilter}
                      onChange={(e) => setCatalogueCategoryFilter(e.target.value)}
                      className="input-theme rounded-xl border px-3 py-1.5 text-xs font-medium"
                    >
                      <option value="ALL">All Categories ({catalogueKpis.totalEditions})</option>
                      {catalogueKpis.categories.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              {/* Active Counter & Reset */}
              <div className="flex items-center justify-between text-xs ink-secondary pt-0.5">
                <div className="flex items-center gap-2">
                  <span>
                    Showing <strong className="ink-primary font-bold">{filteredCatalogue.length}</strong> of {catalogueKpis.totalEditions} works
                  </span>
                  {(catalogueModeFilter !== "ALL" || catalogueCategoryFilter !== "ALL" || catalogueStatusFilter !== "ALL" || catalogueSearchQuery) && (
                    <button
                      type="button"
                      onClick={() => {
                        setCatalogueModeFilter("ALL");
                        setCatalogueCategoryFilter("ALL");
                        setCatalogueStatusFilter("ALL");
                        setCatalogueSearchQuery("");
                      }}
                      className="text-[11px] ink-accent font-medium hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <span>✕ Reset filters</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Catalogue Table with Expandable Variant Trays */}
            <div className="rounded-2xl border border-theme surface-card shadow-xs overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="surface-inset border-b border-theme text-[11px] uppercase tracking-wider ink-secondary font-bold">
                  <tr>
                    <th className="py-3.5 px-4">Product Work</th>
                    <th className="py-3.5 px-4">Category / Taxon</th>
                    <th className="py-3.5 px-4">Purchase Mode</th>
                    <th className="py-3.5 px-4">Pricing</th>
                    <th className="py-3.5 px-4">Variants / Editions</th>
                    <th className="py-3.5 px-4">Stock Ledger</th>
                    <th className="py-3.5 px-4">Delivery Zones (A–E)</th>
                    <th className="py-3.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-theme">
                  {filteredCatalogue.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-12 text-center text-xs ink-secondary">
                        <p className="font-semibold ink-primary">No catalogue works match the selected search or filter criteria.</p>
                        <button
                          type="button"
                          onClick={() => {
                            setCatalogueModeFilter("ALL");
                            setCatalogueCategoryFilter("ALL");
                            setCatalogueStatusFilter("ALL");
                            setCatalogueSearchQuery("");
                          }}
                          className="mt-2 px-3 py-1.5 rounded-xl surface-inset ink-accent hover:surface-sub text-xs font-semibold border border-theme shadow-2xs"
                        >
                          Reset Filters
                        </button>
                      </td>
                    </tr>
                  ) : (
                    filteredCatalogue.map((item) => {
                      const isExpanded = expandedCatalogueItemIds.has(item.id);
                      const hasVariants = item.variants && item.variants.length > 0;

                      return (
                        <Fragment key={item.id}>
                          <tr className={`transition-colors ${isExpanded ? "surface-inset" : "surface-row-hover"}`}>
                            <td className="py-4 px-4 font-semibold ink-primary">
                              <div className="flex items-center gap-3">
                                {item.primaryImageUrl ? (
                                  <img
                                    src={item.primaryImageUrl}
                                    alt={item.name}
                                    className="h-10 w-10 rounded-lg object-contain surface-inset border border-theme p-0.5 shrink-0"
                                  />
                                ) : (
                                  <div
                                    className="h-10 w-10 rounded-lg border border-theme flex items-center justify-center text-[10px] ink-primary font-bold shrink-0"
                                    style={{ backgroundColor: palette.thumbnailBg }}
                                  >
                                    {item.name.slice(0, 2).toUpperCase()}
                                  </div>
                                )}
                                <div>
                                  <div className="flex items-center gap-2">
                                    <span className="ink-primary font-bold block">{item.name}</span>
                                    <a
                                      href={getStorefrontUrl(`/product/${item.slug}`)}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="text-[10px] ink-accent hover:underline flex items-center gap-0.5 font-normal"
                                      title="Open live storefront PDP"
                                    >
                                      ↗
                                    </a>
                                  </div>
                                  <span className="block text-[10px] font-mono ink-secondary">
                                    {item.sku ? `${item.sku} · ` : ""}{item.slug}
                                  </span>
                                </div>
                              </div>
                            </td>
                            <td className="py-4 px-4 ink-secondary">
                              <span className="ink-primary font-semibold block">{item.category}</span>
                              {item.subcategory && (
                                <span className="text-[10px] ink-accent font-medium block">{item.subcategory}</span>
                              )}
                            </td>
                            <td className="py-4 px-4">
                              <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold tracking-wide border shadow-2xs ${
                                item.mode === "READY_STOCK"
                                  ? "badge-success"
                                  : item.mode === "MADE_TO_ORDER"
                                  ? "badge-warning"
                                  : "badge-info"
                              }`}>
                                {item.mode === "READY_STOCK" ? "Ready Stock" : item.mode === "MADE_TO_ORDER" ? "Made to Order" : "Bespoke Quote"}
                              </span>
                            </td>
                            <td className="py-4 px-4 font-mono font-bold ink-primary text-xs">
                              {item.isVariablePrice && item.minPriceRupees
                                ? `From ${formatPrice(item.minPriceRupees)}`
                                : formatPrice(item.priceRupees)}
                            </td>
                            <td className="py-4 px-4 text-xs">
                              {hasVariants ? (
                                <button
                                  type="button"
                                  onClick={() => toggleCatalogueItemExpanded(item.id)}
                                  className="px-2.5 py-1 rounded-lg surface-card hover:surface-sub border border-theme-strong text-[11px] ink-accent font-semibold flex items-center gap-1.5 transition-colors shadow-2xs"
                                >
                                  <span>{isExpanded ? "▲ Hide" : "▼ View"}</span>
                                  <span className="font-bold ink-primary">{item.variants?.length}</span>
                                  <span>Editions</span>
                                </button>
                              ) : (
                                <span className="text-[11px] ink-secondary">Standard Edition</span>
                              )}
                            </td>
                            <td className="py-4 px-4">
                              {item.mode === "READY_STOCK" ? (
                                <div className="text-[11px]">
                                  <span className="ink-success font-bold">{item.availableStock} Available</span>
                                  {item.reservedStock > 0 && (
                                    <span className="ink-warning block font-medium">({item.reservedStock} Reserved)</span>
                                  )}
                                </div>
                              ) : (
                                <span className="text-[11px] ink-secondary font-medium">Workshop On-Demand</span>
                              )}
                            </td>
                            <td className="py-4 px-4">
                              <div className="flex items-center gap-1" title="Delivery Zone Coverage (Click zone to toggle allowed/restricted)">
                                {DELIVERY_ZONES_CONFIG.map((z) => {
                                  const isAllowed = (item.allowedDeliveryZones || ["ZONE_A", "ZONE_B", "ZONE_C", "ZONE_D", "ZONE_E"]).includes(z.code);
                                  return (
                                    <button
                                      key={z.code}
                                      type="button"
                                      onClick={() => handleToggleProductZone(item.id, z.code)}
                                      title={`${z.name}: ${z.label} (${isAllowed ? "Allowed — Click to Restrict" : "Restricted — Click to Allow"})`}
                                      className={`h-5 w-5 rounded text-[10px] font-bold font-mono transition-all flex items-center justify-center ${
                                        isAllowed
                                          ? "badge-success  shadow-2xs hover:scale-105"
                                          : "badge-neutral   line-through opacity-70 hover:opacity-100"
                                      }`}
                                    >
                                      {z.letter}
                                    </button>
                                  );
                                })}
                              </div>
                            </td>
                            <td className="py-4 px-4 text-right space-x-2">
                              <button
                                type="button"
                                onClick={() => setReviewedProduct(item)}
                                className="px-3 py-1 rounded-lg surface-card ink-primary border border-theme-strong text-xs font-semibold hover:surface-sub transition-colors shadow-2xs"
                              >
                                Review Specs ↗
                              </button>
                              <button
                                type="button"
                                onClick={() => handleTogglePublish(item.id)}
                                className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors ${
                                  item.isPublished
                                    ? "btn-raised btn-raised-emerald"
                                    : "btn-raised btn-raised-neutral border border-theme   "
                                }`}
                              >
                                {item.isPublished ? "Published" : "Draft"}
                              </button>
                            </td>
                          </tr>

                          {/* Expandable Variant Tray */}
                          {isExpanded && hasVariants && (
                            <tr className="surface-inset border-b border-theme">
                              <td colSpan={8} className="p-4 pl-12">
                                <div className="space-y-3">
                                  <div className="flex items-center justify-between border-b border-theme pb-2">
                                    <div className="flex items-center gap-2">
                                      <span className="text-[10px] uppercase font-bold ink-accent tracking-wider">
                                        Configured Variant Editions for {item.name}
                                      </span>
                                      <span className="text-[10px] ink-secondary">
                                        ({item.variants?.length} unique finishes)
                                      </span>
                                    </div>
                                    <span className="text-[10px] ink-secondary">
                                      Wishlist &amp; Cart Granular SKU Mapping
                                    </span>
                                  </div>

                                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                    {item.variants?.map((v) => (
                                      <div
                                        key={v.id}
                                        className="p-3.5 rounded-xl surface-card border border-theme space-y-2 hover:border-theme transition-all text-xs shadow-xs"
                                      >
                                        <div className="flex items-start justify-between gap-3">
                                          <div className="flex items-center gap-3">
                                            {v.imageUrl ? (
                                              <img
                                                src={v.imageUrl}
                                                alt={v.title}
                                                className="h-12 w-12 rounded-lg object-contain surface-inset border border-theme p-1 shrink-0"
                                              />
                                            ) : (
                                              <div
                                                className="h-12 w-12 rounded-lg border border-theme flex items-center justify-center text-[10px] ink-primary font-bold shrink-0"
                                                style={{ backgroundColor: palette.thumbnailBg }}
                                              >
                                                VAR
                                              </div>
                                            )}
                                            <div>
                                              <strong className="ink-primary block font-bold text-xs">{v.title}</strong>
                                              <span className="font-mono text-[10px] ink-accent block font-medium">{v.sku}</span>
                                            </div>
                                          </div>
                                          <div className="text-right">
                                            <span className="font-mono font-bold ink-primary block text-xs">
                                              {formatPrice(v.priceRupees)}
                                            </span>
                                            {item.mode === "READY_STOCK" ? (
                                              <span className="text-[10px] ink-success font-semibold">
                                                {v.stock} in stock
                                              </span>
                                            ) : (
                                              <span className="text-[10px] ink-secondary">Workshop On-Demand</span>
                                            )}
                                          </div>
                                        </div>

                                        {v.materialFinish && (
                                          <div className="text-[11px] ink-secondary surface-inset p-2 rounded-lg border border-theme">
                                            <span className="ink-secondary block text-[9px] uppercase font-bold">Material &amp; Finish</span>
                                            <span className="ink-primary font-medium">{v.materialFinish}</span>
                                          </div>
                                        )}

                                        <div className="flex items-center justify-between text-[10px] ink-secondary pt-1 border-t border-theme">
                                          <span>{v.dimensions ? `Dims: ${v.dimensions}` : "Dimensions standard"}</span>
                                          <span>{v.weightGrams ? `${(v.weightGrams / 1000).toFixed(2)} kg` : ""}</span>
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}        {/* TAB 8: DELIVERY PIN CODES & SLABS */}
        {activeTab === "FULFILLMENT" && fulfillmentSubTab === "PINCODES" && (
          <LogisticsTab
            staffName={currentStaff.name}
            staffRole={currentStaff.role}
            onLogAudit={logAuditAction}
            onPincodesUpdated={(rows) => setPincodes(rows as any)}
          />
        )}

        {/* TAB 9: SYSTEM & SETTINGS */}
        {activeTab === "STUDIO_GOVERNANCE" && governanceSubTab === "SETTINGS" && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-theme pb-3 gap-3">
              <div>
                <h2 className="text-base font-semibold ink-primary">System Settings &amp; Infrastructure</h2>
                <p className="text-xs ink-secondary">
                  Maintenance controls, transactional SMTP infrastructure mapping, and state backup exports.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={getStorefrontUrl("/")}
                  target="_blank"
                  rel="noreferrer"
                  className="px-3 py-1.5 rounded-xl surface-card hover:surface-sub ink-accent hover:opacity-90 border border-theme text-xs font-semibold transition-colors flex items-center gap-1.5"
                >
                  <span>↗</span>
                  <span>View Live Storefront</span>
                </a>
              </div>
            </div>

            {/* 4 Top KPI Pulse Cards */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="p-4 rounded-2xl surface-card border border-theme">
                <span className="text-[10px] uppercase font-bold ink-secondary tracking-wider block">Storefront Checkout</span>
                <span className={`text-xl font-mono font-bold mt-1 block truncate ${maintenanceMode ? "ink-danger" : "ink-success"}`}>
                  {maintenanceMode ? "FROZEN (Maintenance)" : "ACTIVE (Live)"}
                </span>
                <div className="text-[11px] ink-secondary mt-0.5 flex items-center justify-between">
                  <span>{maintenanceMode ? "Payments blocked" : "Orders accepting"}</span>
                  <span className={maintenanceMode ? "ink-danger font-medium" : "ink-success font-medium"}>
                    {maintenanceMode ? "Maintenance" : "Healthy ✓"}
                  </span>
                </div>
              </div>

              <div className="p-4 rounded-2xl surface-card border border-theme">
                <span className="text-[10px] uppercase font-bold ink-secondary tracking-wider block">Studio Hiatus / Broadcast</span>
                <span className={`text-xl font-mono font-bold mt-1 block truncate ${studioHiatus ? "ink-warning" : announcementBanner ? "ink-info" : "ink-muted"}`}>
                  {studioHiatus ? "HIATUS ACTIVE" : announcementBanner ? "BROADCASTING" : "STANDBY"}
                </span>
                <div className="text-[11px] ink-secondary mt-0.5 flex items-center justify-between">
                  <span>Header notification bar</span>
                  <span className="ink-accent font-medium">{studioHiatus ? "Hiatus Banner" : "Standard"}</span>
                </div>
              </div>

              <div className="p-4 rounded-2xl surface-card border border-theme">
                <span className="text-[10px] uppercase font-bold ink-secondary tracking-wider block">Statutory GST Entity</span>
                <span className="text-xl font-mono font-bold ink-accent mt-1 block truncate">
                  {sellerDetails.gstin || "07AABCV1234F1Z5"}
                </span>
                <div className="text-[11px] ink-secondary mt-0.5 flex items-center justify-between">
                  <span>State {sellerDetails.stateCode || "07"} (Delhi)</span>
                  <span className="ink-success font-medium">Rule 46 &amp; 53 ✓</span>
                </div>
              </div>

              <div className="p-4 rounded-2xl surface-card border border-theme">
                <span className="text-[10px] uppercase font-bold ink-secondary tracking-wider block">Operational Snapshot</span>
                <span className="text-xl font-mono font-bold ink-primary mt-1 block">
                  {orders.length + customers.length + tickets.length + auditLogs.length} Entities
                </span>
                <div className="text-[11px] ink-secondary mt-0.5 flex items-center justify-between">
                  <span>{orders.length} orders · {customers.length} patrons</span>
                  <span className="ink-success font-medium">Export Ready</span>
                </div>
              </div>
            </div>

            {/* Visual Infrastructure & Service Topology Matrix */}
            <div className="p-5 rounded-2xl surface-card border border-theme space-y-3">
              <div className="flex items-center justify-between border-b border-theme pb-2">
                <h3 className="text-xs uppercase font-bold ink-accent tracking-wider flex items-center gap-2">
                  <span>System Architecture &amp; Service Topology</span>
                  <span className="px-2 py-0.5 rounded text-[9px] badge-success font-mono">
                    All Nodes Operational
                  </span>
                </h3>
                <span className="text-[11px] ink-muted font-mono">devMachine (192.168.1.100)</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
                <div className="p-3.5 rounded-xl surface-inset border border-theme space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold ink-primary">Storefront Web</span>
                    <span className="h-2 w-2 rounded-full bg-emerald-400" />
                  </div>
                  <div className="text-[11px] font-mono ink-accent">Port :3001</div>
                  <p className="text-[10px] ink-secondary">Next.js 16 App Router · Dynamic ISR / SSR</p>
                </div>

                <div className="p-3.5 rounded-xl surface-inset border border-theme space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold ink-primary">Studio Admin</span>
                    <span className="h-2 w-2 rounded-full bg-emerald-400" />
                  </div>
                  <div className="text-[11px] font-mono ink-accent">Port :3002</div>
                  <p className="text-[10px] ink-secondary">Vite SPA · RBAC Active: {currentStaff.name}</p>
                </div>

                <div className="p-3.5 rounded-xl surface-inset border border-theme space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold ink-primary">Database Engine</span>
                    <span className="h-2 w-2 rounded-full bg-emerald-400" />
                  </div>
                  <div className="text-[11px] font-mono ink-accent">PostgreSQL / SQLite</div>
                  <p className="text-[10px] ink-secondary">Prisma ORM · Immutable Audit Tables</p>
                </div>

                <div className="p-3.5 rounded-xl surface-inset border border-theme space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold ink-primary">Transactional Mail</span>
                    <span className="h-2 w-2 rounded-full bg-emerald-400" />
                  </div>
                  <div className="text-[11px] font-mono ink-accent">SMTP / Mail Relay</div>
                  <p className="text-[10px] ink-secondary">Queued confirmations &amp; luxury patron notices</p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Card 1: Maintenance Mode & Studio Hiatus Governance */}
              <div className="p-6 rounded-2xl surface-card border border-theme space-y-5">
                <div className="flex items-center justify-between border-b border-theme pb-3">
                  <div>
                    <h3 className="font-semibold text-sm ink-primary">Storefront Checkout Freeze (Maintenance)</h3>
                    <p className="text-[11px] ink-secondary">
                      Freezes checkout and transactions while keeping product catalog reviewable.
                    </p>
                  </div>
                  <button
                type="button"
                    onClick={handleToggleMaintenance}
                    className={`btn-raised px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      maintenanceMode
                        ? "-danger hover:bg-rose-900"
                        : "surface-sub ink-secondary border border-theme hover:opacity-90"
                    }`}
                  >
                    {maintenanceMode ? "Maintenance Active" : "Storefront Live"}
                  </button>
                </div>

                {maintenanceMode && (
                  <div className="p-3 rounded-xl bg-amber-950/40 border border-amber-800 space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="ink-warning font-semibold">Staff Storefront Bypass Preview</span>
                      <button
                        type="button"
                        onClick={handleGenerateBypassToken}
                        className="btn-raised btn-raised-neutral px-2.5 py-1 rounded-lg font-semibold text-[11px] transition-colors"
                      >
                        Generate Bypass Token Link ↗
                      </button>
                    </div>
                    {maintenanceBypassToken && (
                      <div className="font-mono text-[10px] ink-warning break-all surface-inset p-2 rounded border border-amber-900/50">
                        Token: {maintenanceBypassToken}
                      </div>
                    )}
                    <p className="text-[10px] ink-secondary">
                      Generates a cryptographically signed bypass URL allowing studio staff to browse and test the storefront while checkout is frozen for public patrons.
                    </p>
                  </div>
                )}

                <div className="flex items-center justify-between border-b border-theme pb-3">
                  <div>
                    <h3 className="font-semibold text-sm ink-primary">Studio Hiatus Banner</h3>
                    <p className="text-[11px] ink-secondary">
                      Displays top notification bar alerting patrons of scheduled studio pauses.
                    </p>
                  </div>
                  <button
                type="button"
                    onClick={handleToggleHiatus}
                    className={`btn-raised px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      studioHiatus
                        ? "badge-warning hover:bg-amber-900"
                        : "surface-sub ink-secondary border border-theme hover:opacity-90"
                    }`}
                  >
                    {studioHiatus ? "Hiatus Banner ON" : "Banner Hidden"}
                  </button>
                </div>

                <div className="space-y-2">
                  <label htmlFor="tav-announcementbanner-23" className="text-xs font-semibold ink-primary block">
                    Storefront Broadcast Announcement Text
                  </label>
                  <textarea
                  aria-label="announcementBanner"
                  name="tav_announcementbanner_23"
                  id="tav-announcementbanner-23"
                    rows={2}
                    value={announcementBanner}
                    onChange={(e) => setAnnouncementBanner(e.target.value)}
                    className="input-theme w-full rounded-xl border p-3 text-xs"
                    placeholder="Enter announcement text to broadcast to storefront visitors..."
                  />
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[10px] ink-secondary">
                      Broadcasts live on the storefront header.
                    </span>
                    <button
                type="button"
                      onClick={handleSaveAnnouncement}
                      disabled={isSavingSettings}
                      className="btn-raised btn-raised-primary px-4 py-1.5 rounded-lg font-semibold text-xs transition-colors disabled:opacity-50"
                    >
                      {isSavingSettings ? "Saving..." : settingsSaveSuccess ? "Saved ✓" : "Save Announcement"}
                    </button>
                  </div>
                </div>
              </div>

              {/* Card 2: Transactional Email (SMTP) Infrastructure */}
              <div className="p-6 rounded-2xl surface-card border border-theme space-y-3">
                <h3 className="font-semibold text-sm ink-primary">Transactional Email Architecture (SMTP)</h3>
                <div className="p-3.5 rounded-xl surface-inset border border-theme space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span className="ink-secondary">Outbound Relay Service:</span>
                    <strong className="ink-primary font-mono">Managed Studio SMTP Relay</strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="ink-secondary">Dispatch Authentication:</span>
                    <span className="ink-success font-semibold">SPF / DKIM / TLS Enforced</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="ink-secondary">Mail Flow:</span>
                    <span className="ink-accent font-medium">Order Confirmations, Balance &amp; Support Threads</span>
                  </div>
                </div>
                <p className="text-[11px] ink-secondary leading-relaxed">
                  Transactional notices (25% deposit confirmation, MTO Day-8 release alerts, carrier AWB dispatch updates, and client support threads) dispatch through the configured production SMTP relay.
                </p>
              </div>

              {/* Card 3: Data Export, Backup, Disaster Recovery & Schema Upgrades */}
              <div className="p-6 rounded-2xl surface-card border border-theme space-y-4">
                <div className="flex items-center justify-between border-b border-theme pb-2">
                  <h3 className="font-semibold text-sm ink-primary flex items-center gap-2">
                    <span>Database Backup, Disaster Recovery &amp; Schema Integrity</span>
                    <span className="px-2 py-0.5 rounded text-[9px] badge-success font-mono">
                      Prisma v6 · v2.4.0 Engine
                    </span>
                  </h3>
                </div>

                <p className="text-xs ink-secondary leading-relaxed">
                  Trigger immediate server-side transactional snapshots, download structured operational JSON states, or inspect schema migration health.
                </p>

                {backupFeedback && (
                  <div className="p-3 rounded-xl badge-success px-2 py-0.5 rounded text-xs ink-success font-mono flex items-center justify-between">
                    <span>✓ {backupFeedback}</span>
                    <button
                type="button" onClick={() => setBackupFeedback(null)} className="text-[11px] opacity-75 hover:opacity-100">✕</button>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <button
                    type="button"
                    onClick={handleTriggerDatabaseBackup}
                    disabled={isGeneratingBackup}
                    className="btn-raised btn-raised-neutral p-3 rounded-xl border text-left transition-colors disabled:opacity-50"
                  >
                    <div className="text-xs font-semibold ink-primary flex items-center justify-between">
                      <span>Server DB Backup Snapshot</span>
                      <span>💾</span>
                    </div>
                    <p className="text-[10px] ink-secondary mt-1">
                      {isGeneratingBackup ? "Generating SHA-256 tar.gz..." : "Create immutable /var/backups archive"}
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={handleExportStateSnapshot}
                    className="btn-raised btn-raised-neutral p-3 rounded-xl border text-left transition-colors"
                  >
                    <div className="text-xs font-semibold ink-primary flex items-center justify-between">
                      <span>Download JSON Snapshot</span>
                      <span>📥</span>
                    </div>
                    <p className="text-[10px] ink-secondary mt-1">
                      Export full live memory ({orders.length + customers.length + inventory.length} records)
                    </p>
                  </button>
                </div>

                <div className="p-3.5 rounded-xl surface-inset border border-theme space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="ink-secondary">Active Migration Head:</span>
                    <span className="font-mono ink-success font-semibold">
                      {appliedMigrationsCount !== null
                        ? `${appliedMigrationsCount} Applied (Prisma PostgreSQL)`
                        : schemaModelsCount !== null
                        ? `${schemaModelsCount} PostgreSQL Tables Synced (Prisma)`
                        : backendStatus === "connected"
                        ? "Prisma Schema Synced (Live PostgreSQL)"
                        : "Checking Prisma Migrations..."}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="ink-secondary">Forward Upgrade Compatibility:</span>
                    <span className="ink-accent font-semibold">Zero-Downtime Safe</span>
                  </div>
                </div>
              </div>

              {/* Card 4: Legal Entity & Statutory GST Invoice Configuration */}
              <div className="md:col-span-2 p-6 rounded-2xl surface-card border border-theme space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-theme pb-3 gap-2">
                  <div>
                    <h3 className="font-semibold text-sm ink-primary flex items-center gap-2">
                      <span>Legal Entity &amp; Statutory GST Invoice Configuration</span>
                      <span className="text-[10px] badge-warm ink-accent px-2 py-0.5 rounded font-mono">
                        Rule 46 &amp; Rule 53 Compliant
                      </span>
                    </h3>
                    <p className="text-[11px] ink-secondary">
                      Authoritative legal details printed on customer GST Tax Invoices, Credit Notes, and statutory PDF downloads.
                    </p>
                  </div>
                  <button
                type="button"
                    onClick={handleSaveSellerDetails}
                    disabled={isSavingSellerDetails}
                    className="btn-raised btn-raised-primary px-5 py-2 rounded-xl font-semibold text-xs transition-colors disabled:opacity-50 shrink-0"
                  >
                    {isSavingSellerDetails ? "Saving..." : sellerDetailsSaveSuccess ? "Saved to Database ✓" : "Save Legal Details"}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                  <div>
                    <label htmlFor="tav-sellerdetails-legalentitynam-24" className="text-[11px] ink-secondary font-medium block mb-1">
                      Legal Entity Name (Registered)
                    </label>
                    <input
                  aria-label="sellerDetails.legalEntityName"
                  name="tav_sellerdetails_legalentitynam_24"
                  id="tav-sellerdetails-legalentitynam-24"
                      type="text"
                      value={sellerDetails.legalEntityName}
                      onChange={(e) => setSellerDetails({ ...sellerDetails, legalEntityName: e.target.value })}
                      className="input-theme w-full rounded-xl border px-3 py-2"
                    />
                  </div>
                  <div>
                    <label htmlFor="tav-sellerdetails-brandname-25" className="text-[11px] ink-secondary font-medium block mb-1">
                      Brand / Trade Name
                    </label>
                    <input
                  aria-label="sellerDetails.brandName"
                  name="tav_sellerdetails_brandname_25"
                  id="tav-sellerdetails-brandname-25"
                      type="text"
                      value={sellerDetails.brandName}
                      onChange={(e) => setSellerDetails({ ...sellerDetails, brandName: e.target.value })}
                      className="input-theme w-full rounded-xl border px-3 py-2"
                    />
                  </div>
                  <div>
                    <label htmlFor="tav-sellerdetails-businessunitli-26" className="text-[11px] ink-secondary font-medium block mb-1">
                      Business Unit Relationship Line
                    </label>
                    <input
                  aria-label="sellerDetails.businessUnitLine"
                  name="tav_sellerdetails_businessunitli_26"
                  id="tav-sellerdetails-businessunitli-26"
                      type="text"
                      value={sellerDetails.businessUnitLine}
                      onChange={(e) => setSellerDetails({ ...sellerDetails, businessUnitLine: e.target.value })}
                      className="input-theme w-full rounded-xl border px-3 py-2"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 text-xs">
                  <div>
                    <label htmlFor="tav-sellerdetails-gstin-27" className="text-[11px] ink-secondary font-medium block mb-1">
                      GSTIN (15-Character)
                    </label>
                    <input
                  aria-label="sellerDetails.gstin"
                  name="tav_sellerdetails_gstin_27"
                  id="tav-sellerdetails-gstin-27"
                      type="text"
                      value={sellerDetails.gstin}
                      onChange={(e) => setSellerDetails({ ...sellerDetails, gstin: e.target.value.toUpperCase() })}
                      className="input-theme w-full rounded-xl border px-3 py-2 font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="tav-sellerdetails-pan-28" className="text-[11px] ink-secondary font-medium block mb-1">
                      Permanent Account Number (PAN)
                    </label>
                    <input
                  aria-label="sellerDetails.pan"
                  name="tav_sellerdetails_pan_28"
                  id="tav-sellerdetails-pan-28"
                      type="text"
                      value={sellerDetails.pan}
                      onChange={(e) => setSellerDetails({ ...sellerDetails, pan: e.target.value.toUpperCase() })}
                      className="input-theme w-full rounded-xl border px-3 py-2 font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="tav-sellerdetails-supportemail-29" className="text-[11px] ink-secondary font-medium block mb-1">
                      Support Email
                    </label>
                    <input
                  aria-label="sellerDetails.supportEmail"
                  name="tav_sellerdetails_supportemail_29"
                  id="tav-sellerdetails-supportemail-29"
                      type="text"
                      value={sellerDetails.supportEmail}
                      onChange={(e) => setSellerDetails({ ...sellerDetails, supportEmail: e.target.value })}
                      className="input-theme w-full rounded-xl border px-3 py-2"
                    />
                  </div>
                  <div>
                    <label htmlFor="tav-sellerdetails-deskhours-30" className="text-[11px] ink-secondary font-medium block mb-1">
                      Support Desk Hours
                    </label>
                    <input
                  aria-label="sellerDetails.deskHours"
                  name="tav_sellerdetails_deskhours_30"
                  id="tav-sellerdetails-deskhours-30"
                      type="text"
                      value={sellerDetails.deskHours}
                      onChange={(e) => setSellerDetails({ ...sellerDetails, deskHours: e.target.value })}
                      className="input-theme w-full rounded-xl border px-3 py-2"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 text-xs">
                  <div className="sm:col-span-2">
                    <label htmlFor="tav-sellerdetails-registeredaddr-31" className="text-[11px] ink-secondary font-medium block mb-1">
                      Registered Address Line 1
                    </label>
                    <input
                  aria-label="sellerDetails.registeredAddressLine1"
                  name="tav_sellerdetails_registeredaddr_31"
                  id="tav-sellerdetails-registeredaddr-31"
                      type="text"
                      value={sellerDetails.registeredAddressLine1}
                      onChange={(e) => setSellerDetails({ ...sellerDetails, registeredAddressLine1: e.target.value })}
                      className="input-theme w-full rounded-xl border px-3 py-2"
                    />
                  </div>
                  <div>
                    <label htmlFor="tav-sellerdetails-city-32" className="text-[11px] ink-secondary font-medium block mb-1">
                      City
                    </label>
                    <input
                  aria-label="sellerDetails.city"
                  name="tav_sellerdetails_city_32"
                  id="tav-sellerdetails-city-32"
                      type="text"
                      value={sellerDetails.city}
                      onChange={(e) => setSellerDetails({ ...sellerDetails, city: e.target.value })}
                      className="input-theme w-full rounded-xl border px-3 py-2"
                    />
                  </div>
                  <div>
                    <label htmlFor="tav-sellerdetails-pincode-33" className="text-[11px] ink-secondary font-medium block mb-1">
                      PIN Code
                    </label>
                    <input
                  aria-label="sellerDetails.pincode"
                  name="tav_sellerdetails_pincode_33"
                  id="tav-sellerdetails-pincode-33"
                      type="text"
                      maxLength={6}
                      value={sellerDetails.pincode}
                      onChange={(e) => setSellerDetails({ ...sellerDetails, pincode: e.target.value })}
                      className="input-theme w-full rounded-xl border px-3 py-2 font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                  <div>
                    <label htmlFor="tav-sellerdetails-state-34" className="text-[11px] ink-secondary font-medium block mb-1">
                      State Name
                    </label>
                    <input
                  aria-label="sellerDetails.state"
                  name="tav_sellerdetails_state_34"
                  id="tav-sellerdetails-state-34"
                      type="text"
                      value={sellerDetails.state}
                      onChange={(e) => setSellerDetails({ ...sellerDetails, state: e.target.value })}
                      className="input-theme w-full rounded-xl border px-3 py-2"
                    />
                  </div>
                  <div>
                    <label htmlFor="tav-sellerdetails-statecode-35" className="text-[11px] ink-secondary font-medium block mb-1">
                      GST State Code (e.g. 07 for Delhi)
                    </label>
                    <input
                  aria-label="sellerDetails.stateCode"
                  name="tav_sellerdetails_statecode_35"
                  id="tav-sellerdetails-statecode-35"
                      type="text"
                      maxLength={2}
                      value={sellerDetails.stateCode}
                      onChange={(e) => setSellerDetails({ ...sellerDetails, stateCode: e.target.value })}
                      className="input-theme w-full rounded-xl border px-3 py-2 font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="tav-sellerdetails-country-36" className="text-[11px] ink-secondary font-medium block mb-1">
                      Country
                    </label>
                    <input
                  aria-label="sellerDetails.country"
                  name="tav_sellerdetails_country_36"
                  id="tav-sellerdetails-country-36"
                      type="text"
                      value={sellerDetails.country}
                      onChange={(e) => setSellerDetails({ ...sellerDetails, country: e.target.value })}
                      className="input-theme w-full rounded-xl border px-3 py-2"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 9B: TEAM & RBAC GOVERNANCE */}
        {activeTab === "STUDIO_GOVERNANCE" && governanceSubTab === "TEAM" && (
          <TeamRbacPanel
            staffDirectory={staffDirectory}
            currentStaff={currentStaff}
            onSaveStaffDirectory={handleSaveStaffDirectory}
            onSelectStaff={handleStaffChange}
            onNotify={(msg, isError) => setActionFeedback({ type: isError ? "error" : "success", text: msg })}
          />
        )}

        {/* TAB 10: IMMUTABLE AUDIT LOG */}
        {activeTab === "STUDIO_GOVERNANCE" && governanceSubTab === "AUDIT" && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-theme pb-3 gap-3">
              <div>
                <h2 className="text-base font-semibold ink-primary">Immutable Operational Audit Trail (TAV-12)</h2>
                <p className="text-xs ink-secondary">
                  Append-only chronological log of all sensitive staff operations, production releases, refunds, and AWB entries.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs ink-secondary">
                  Showing <strong className="ink-primary">{filteredAuditLogs.length}</strong> of {auditLogs.length} events
                </span>
                <button
                  type="button"
                  onClick={handleExportAuditCsv}
                  className="btn-raised btn-raised-neutral px-3.5 py-1.5 rounded-xl font-semibold text-xs transition-colors flex items-center gap-1.5"
                  title="Export filtered audit trail as CSV for statutory audit compliance"
                >
                  <span>⤓</span>
                  <span>Export CSV</span>
                </button>
              </div>
            </div>

            {/* 4 Top KPI Pulse Cards */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="p-4 rounded-2xl surface-card border border-theme">
                <span className="text-[10px] uppercase font-bold ink-secondary tracking-wider block">Total Recorded Operations</span>
                <span className="text-2xl font-mono font-bold ink-primary mt-1 block">
                  {auditKpis.total}
                </span>
                <div className="text-[11px] ink-secondary mt-0.5 flex items-center justify-between">
                  <span>Append-only ledger</span>
                  <span className="ink-accent font-medium">TAV-12 Compliant</span>
                </div>
              </div>

              <div className="p-4 rounded-2xl surface-card border border-theme">
                <span className="text-[10px] uppercase font-bold ink-secondary tracking-wider block">Active Staff Actors</span>
                <span className="text-2xl font-mono font-bold ink-info mt-1 block">
                  {auditKpis.uniqueActors} Actors
                </span>
                <div className="text-[11px] ink-secondary mt-0.5 flex items-center justify-between">
                  <span>Authorized roles</span>
                  <span className="ink-info font-medium">RBAC Guarded</span>
                </div>
              </div>

              <div className="p-4 rounded-2xl surface-card border border-theme">
                <span className="text-[10px] uppercase font-bold ink-secondary tracking-wider block">Logged Today (IST)</span>
                <span className="text-2xl font-mono font-bold ink-success mt-1 block">
                  {auditKpis.loggedToday} Events
                </span>
                <div className="text-[11px] ink-secondary mt-0.5 flex items-center justify-between">
                  <span>Current operational day</span>
                  <span className="ink-success font-medium">Live Telemetry</span>
                </div>
              </div>

              <div className="p-4 rounded-2xl surface-card border border-theme">
                <span className="text-[10px] uppercase font-bold ink-secondary tracking-wider block">Sensitive Operations</span>
                <span className="text-2xl font-mono font-bold ink-warning mt-1 block">
                  {auditKpis.sensitiveActions} Events
                </span>
                <div className="text-[11px] ink-secondary mt-0.5 flex items-center justify-between">
                  <span>AWB / Status / Refunds</span>
                  <span className="ink-warning font-medium">Security Monitored</span>
                </div>
              </div>
            </div>

            {/* Filter & Search Bar */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 surface-sub p-3.5 rounded-2xl border border-theme">
              <div>
                <label htmlFor="tav-action-entity-id-staff-detai-37" className="block text-[10px] font-semibold uppercase tracking-wider ink-secondary mb-1">
                  Search Audit Trail
                </label>
                <input
                  aria-label="Action, entity ID, staff, details..."
                  name="tav_action_entity_id_staff_detai_37"
                  id="tav-action-entity-id-staff-detai-37"
                  type="text"
                  placeholder="Action, entity ID, staff, details..."
                  value={auditSearchQuery}
                  onChange={(e) => {
                    setAuditSearchQuery(e.target.value);
                    setAuditPage(1);
                  }}
                  className="input-theme w-full rounded-xl border px-3 py-2 text-xs"
                />
              </div>

              <div>
                <label htmlFor="tav-auditstafffilter-38" className="block text-[10px] font-semibold uppercase tracking-wider ink-secondary mb-1">
                  Staff Member
                </label>
                <select
                  aria-label="auditStaffFilter"
                  name="tav_auditstafffilter_38"
                  id="tav-auditstafffilter-38"
                  value={auditStaffFilter}
                  onChange={(e) => {
                    setAuditStaffFilter(e.target.value);
                    setAuditPage(1);
                  }}
                  className="input-theme w-full rounded-xl border px-3 py-2 text-xs"
                >
                  <option value="ALL">All Staff Members ({auditUniqueStaff.length})</option>
                  {auditUniqueStaff.map((staff) => (
                    <option key={staff} value={staff}>
                      {staff}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="tav-auditactionfilter-39" className="block text-[10px] font-semibold uppercase tracking-wider ink-secondary mb-1">
                  Action Type
                </label>
                <select
                  aria-label="auditActionFilter"
                  name="tav_auditactionfilter_39"
                  id="tav-auditactionfilter-39"
                  value={auditActionFilter}
                  onChange={(e) => {
                    setAuditActionFilter(e.target.value);
                    setAuditPage(1);
                  }}
                  className="input-theme w-full rounded-xl border px-3 py-2 text-xs"
                >
                  <option value="ALL">All Action Types ({auditUniqueActions.length})</option>
                  {auditUniqueActions.map((action) => (
                    <option key={action} value={action}>
                      {action}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Audit Table */}
            <div className="rounded-2xl border border-theme surface-card overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="surface-sub border-b border-theme text-[11px] uppercase tracking-wider ink-secondary">
                  <tr>
                    <th className="py-3 px-4">Timestamp (IST)</th>
                    <th className="py-3 px-4">Staff Member</th>
                    <th className="py-3 px-4">Action</th>
                    <th className="py-3 px-4">Entity</th>
                    <th className="py-3 px-4">Operation Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-theme">
                  {filteredAuditLogs.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-xs ink-secondary">
                        No audit events match the selected search or filters.
                      </td>
                    </tr>
                  ) : (
                    filteredAuditLogs.slice((auditPage - 1) * 25, auditPage * 25).map((log) => {
                      const isSensitive = /STATUS|REFUND|AWB|PAYMENT|HIATUS|MAINTENANCE|PUBLISH|DISPATCH/i.test(log.action);
                      const isTicket = /TICKET|REPLY|MESSAGE/i.test(log.action);
                      const isOrder = /ORDER|DISPATCH|AWB/i.test(log.action);

                      return (
                        <tr key={log.id} className="hover:surface-sub transition-colors font-mono">
                          <td className="py-3.5 px-4 text-[11px] ink-secondary whitespace-nowrap">{log.timestamp}</td>
                          <td className="py-3.5 px-4 font-sans font-semibold ink-primary whitespace-nowrap">{log.staffName}</td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                                isSensitive
                                  ? "badge-warning border-amber-800"
                                  : isTicket
                                  ? "badge-info border-sky-800"
                                  : isOrder
                                  ? "badge-success border-emerald-800"
                                  : "surface-sub ink-accent border-theme"
                              }`}
                            >
                              {log.action}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 text-[11px] ink-primary whitespace-nowrap">
                            <span className="ink-secondary font-sans text-[10px] block">{log.entityType}</span>
                            <span className="font-semibold ink-primary">{log.entityId}</span>
                          </td>
                          <td className="py-3.5 px-4 font-sans text-xs ink-secondary">{log.details}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>

              {/* Pagination Bar */}
              {filteredAuditLogs.length > 25 && (
                <div className="flex items-center justify-between p-3 border-t border-theme text-xs ink-secondary surface-sub">
                  <span>
                    Showing {(auditPage - 1) * 25 + 1}–{Math.min(auditPage * 25, filteredAuditLogs.length)} of {filteredAuditLogs.length} events
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={auditPage <= 1}
                      onClick={() => setAuditPage((p) => Math.max(1, p - 1))}
                      className="px-2.5 py-1 rounded surface-card border border-theme ink-primary disabled:opacity-40 hover:surface-sub transition-colors"
                    >
                      ← Previous
                    </button>
                    <span className="px-2 font-mono ink-primary">
                      Page {auditPage} of {Math.ceil(filteredAuditLogs.length / 25)}
                    </span>
                    <button
                      type="button"
                      disabled={auditPage >= Math.ceil(filteredAuditLogs.length / 25)}
                      onClick={() => setAuditPage((p) => p + 1)}
                      className="px-2.5 py-1 rounded surface-card border border-theme ink-primary disabled:opacity-40 hover:surface-sub transition-colors"
                    >
                      Next →
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
        </>
      )}
      </main>

      {/* Workspace Footer with Parent Entity */}
      <footer className="mt-auto px-8 py-3.5 border-t border-theme text-[11px] ink-secondary flex flex-wrap items-center justify-between gap-4 surface-card">
        <div className="flex items-center gap-2">
          <span className="font-semibold ink-primary">Tavistra Studio Admin</span>
          <span className="ink-muted">·</span>
          <span>A business unit of</span>
          <img
            src="/vdesign-dark.png"
            alt="VDesign"
            className="h-3.5 w-auto object-contain dark:invert opacity-80"
          />
        </div>
        <div className="flex items-center gap-2 font-mono text-[11px]">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 shrink-0" />
          <span>Active Session: <strong className="font-semibold ink-primary">{currentStaff.name}</strong> ({currentStaff.roleLabel})</span>
        </div>
      </footer>
    </div>

      {/* MODAL 1: Selected Order Slide-Over (Elevated z-[60] to stack over customer dossier) */}
      {selectedOrder && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[60] flex items-center justify-center bg-[#040B1A]/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-2xl rounded-2xl surface-card border border-theme p-6 space-y-6 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-theme pb-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono font-bold text-lg ink-primary">{selectedOrder.orderNumber}</span>
                  {selectedOrder.quoteNumber && (
                    <a
                      href={getStorefrontUrl(`/quote/${selectedOrder.quoteNumber}`)}
                      target="_blank"
                      rel="noreferrer"
                      className="px-2 py-0.5 rounded text-[10px] font-semibold badge-warning hover:bg-amber-900 transition-colors"
                    >
                      Originating Quote: {selectedOrder.quoteNumber} ↗
                    </a>
                  )}
                </div>
                <p className="text-xs ink-secondary">Placed {selectedOrder.placedAt}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrder(null)}
                className="text-xs ink-secondary hover:opacity-90"
              >
                ✕ Close
              </button>
            </div>

            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <strong className="ink-secondary block">Client Contact:</strong>
                  <p className="ink-primary font-semibold">{selectedOrder.customerName}</p>
                  <p className="ink-secondary">{selectedOrder.email}</p>
                  <p className="ink-secondary">{selectedOrder.phone}</p>
                </div>
                <div>
                  <strong className="ink-secondary block">Delivery Location:</strong>
                  <p className="ink-primary">{selectedOrder.address}</p>
                  <p className="ink-primary">{selectedOrder.city}, {selectedOrder.state} — {selectedOrder.pincode}</p>
                </div>
              </div>

              <div>
                <strong className="ink-secondary block mb-1">Acquired Pieces:</strong>
                <div className="rounded-xl border border-theme surface-inset divide-y divide-theme">
                  {selectedOrder.items.map((item, idx) => (
                    <div key={idx} className="p-3 flex justify-between">
                      <span className="ink-primary">{item.name} × {item.quantity}</span>
                      <span className="font-semibold ink-primary">{formatPrice(item.priceRupees * item.quantity)}</span>
                    </div>
                  ))}
                </div>
              </div>

              {selectedOrder.status === "CANCELLED" || selectedOrder.status === "REFUNDED" ? (
                <div className="p-4 rounded-xl bg-red-950/30 border border-red-800/60 space-y-3">
                  <div className="flex items-center justify-between border-b border-red-800/40 pb-2">
                    <div>
                      <strong className="ink-danger font-semibold flex items-center gap-1.5 text-xs">
                        <span>⚠️</span> Consignment Cancelled · 100% Pre-Production Statutory Refund
                      </strong>
                      <span className="text-[10px] ink-success font-mono block mt-0.5">
                        Statutory Rule 53 Credit Note: <strong>{deriveCreditNoteNumber(selectedOrder.orderNumber)}</strong>
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <a
                        href={getStorefrontUrl(`/orders/${selectedOrder.id}/invoice?contact=${encodeURIComponent(selectedOrder.email || "")}`)}
                        target="_blank"
                        rel="noreferrer"
                        className="px-2.5 py-1 rounded-lg bg-emerald-950 hover:bg-emerald-900 ink-success border border-emerald-800 text-[11px] font-semibold transition-colors flex items-center gap-1 shadow-sm"
                        title="Open and print official GST Rule 53 Tax Credit Note"
                      >
                        <span>Rule 53 CN</span>
                        <span>📄</span>
                      </a>
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase bg-red-900 ink-primary">
                        {selectedOrder.refund?.status || "COMPLETED"}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 text-xs ink-danger">
                    <div>
                      <span className="ink-secondary block text-[10px] uppercase font-semibold">100% Refund Amount</span>
                      <p className="font-mono font-bold ink-primary text-base">
                        {formatPrice(selectedOrder.refund?.amountRupees ?? selectedOrder.amountPaidRupees)}
                      </p>
                    </div>
                    <div>
                      <span className="ink-secondary block text-[10px] uppercase font-semibold">Cancellation Date</span>
                      <p className="ink-primary font-medium">
                        {selectedOrder.cancelledAt || selectedOrder.placedAt}
                      </p>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-red-800/40 space-y-2">
                    <label htmlFor="tav-refundutrinput-40" className="text-[11px] ink-secondary block font-semibold">
                      Gateway Refund / Bank UTR Reference:
                    </label>
                    <div className="flex gap-2">
                      <input
                  aria-label="refundUtrInput"
                  name="tav_refundutrinput_40"
                  id="tav-refundutrinput-40"
                        type="text"
                        value={refundUtrInput}
                        onChange={(e) => setRefundUtrInput(e.target.value)}
                        placeholder="e.g. REF-173143... or UTR12345678"
                        className="input-theme flex-1 px-3 py-1.5 rounded-lg surface-sub border font-mono text-xs"
                      />
                      <button
                        type="button"
                        disabled={isUpdatingRefund || !refundUtrInput.trim()}
                        onClick={() => handleUpdateRefundReference(selectedOrder.id)}
                        className="px-3 py-1.5 rounded-lg btn-raised-primary shadow-xs font-semibold text-xs transition-colors disabled:opacity-50"
                      >
                        {isUpdatingRefund ? "Saving..." : "Save UTR"}
                      </button>
                    </div>
                    <p className="text-[10px] ink-secondary">
                      Gateway: {selectedOrder.refund?.gateway || "PHONEPE_REFUND"} · Verified: {selectedOrder.refund?.verifiedAt || "Recorded"}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="p-4 rounded-xl surface-sub space-y-2">
                  <div className="flex justify-between ink-secondary">
                    <span>Component 1: Items (Tax-Inclusive):</span>
                    <span className="ink-primary font-semibold">{formatPrice(selectedOrder.itemsSubtotalRupees)}</span>
                  </div>
                  <div className="flex justify-between ink-secondary">
                    <span>Component 2: Insured Delivery Fee:</span>
                    <span className="ink-primary font-semibold">{formatPrice(selectedOrder.deliveryFeeRupees)}</span>
                  </div>
                  <div className="flex justify-between pt-1 border-t border-theme font-bold ink-primary">
                    <span>Total Order Value:</span>
                    <span>{formatPrice(selectedOrder.totalAmountRupees)}</span>
                  </div>
                  <div className="flex justify-between ink-success font-semibold">
                    <span>Amount Verified Paid:</span>
                    <span>{formatPrice(selectedOrder.amountPaidRupees)}</span>
                  </div>
                  {selectedOrder.balanceDueRupees > 0 ? (
                    <div className="flex justify-between ink-warning font-semibold">
                      <span>Pre-Dispatch Balance Due (75%):</span>
                      <span>{formatPrice(selectedOrder.balanceDueRupees)}</span>
                    </div>
                  ) : (
                    <div className="flex justify-between ink-success font-semibold">
                      <span>Payment Settlement:</span>
                      <span>100% Paid & Cleared</span>
                    </div>
                  )}
                </div>
              )}

              <div className="p-3 rounded-xl surface-inset border border-theme space-y-1 text-[11px] ink-secondary">
                <div className="flex justify-between">
                  <span>Milestone Status:</span>
                  <strong className="ink-primary">{selectedOrder.status}</strong>
                </div>
                <div className="flex justify-between">
                  <span>Carrier & AWB:</span>
                  <strong className="ink-primary">
                    {selectedOrder.carrierName} {selectedOrder.awbNumber ? `(${selectedOrder.awbNumber})` : "(Pending)"}
                  </strong>
                </div>
                {parseQcImagesList(selectedOrder.qcImages).length > 0 && (
                  <div className="pt-2">
                    <span className="block mb-1.5 ink-primary font-semibold">
                      Uploaded QC Inspection Photos ({parseQcImagesList(selectedOrder.qcImages).length}):
                    </span>
                    <div className="grid grid-cols-3 gap-2">
                      {parseQcImagesList(selectedOrder.qcImages).map((img, i) => (
                        <img
                          key={i}
                          src={img}
                          alt={`QC ${i + 1}`}
                          className="h-16 w-full object-cover rounded-lg border border-theme"
                        />
                      ))}
                    </div>
                  </div>
                )}

                {/* Inspect Details QC Action Trigger */}
                {canViewWorkshop && selectedOrder.status !== "CANCELLED" && selectedOrder.status !== "REFUNDED" && (
                  <div className="pt-2 border-t border-theme">
                    <button
                      type="button"
                      onClick={() => {
                        setQcOrderModal(selectedOrder);
                        setQcNotesInput(selectedOrder.qcNotes || "");
                        setQcImageInput(parseQcImagesList(selectedOrder.qcImages).join("\n"));
                        setQcUploadError(null);
                      }}
                      className="w-full py-2 rounded-xl surface-sub surface-row-hover border border-theme text-xs font-semibold ink-accent transition-colors flex items-center justify-center gap-2"
                    >
                      <span>📷</span>
                      <span>
                        {parseQcImagesList(selectedOrder.qcImages).length > 0
                          ? `Manage QC Photos (${parseQcImagesList(selectedOrder.qcImages).length}) & Notes`
                          : "Upload Workshop QC Photos & Review"}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-theme pt-4 gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                {selectedOrder.status !== "CANCELLED" &&
                selectedOrder.status !== "REFUNDED" &&
                selectedOrder.status !== "DISPATCHED" &&
                selectedOrder.status !== "DELIVERED" &&
                isActionPermitted(currentStaff.role, "ORDER_CANCEL") && (
                  <button
                    type="button"
                    onClick={() => {
                      setCancelOrderModal(selectedOrder);
                      setCancelOrderReason(
                        selectedOrder.mode === "MADE_TO_ORDER"
                          ? "Statutory 7-day grace cooling cancellation (100% Pre-Production Refund)"
                          : "Client requested design change / alteration (Consignment Re-brief)"
                      );
                      setCancelOrderUtr("");
                      setCancelOrderGateway("PHONEPE_REFUND");
                    }}
                    className="btn-raised btn-raised-danger px-4 py-2 text-xs font-bold shadow-md"
                  >
                    Cancel Order &amp; 100% Refund ✕
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                {selectedOrder.status !== "CANCELLED" && selectedOrder.status !== "REFUNDED" && (
                  <button
                    type="button"
                    onClick={() => setDeliverySlipOrder(selectedOrder)}
                    className="btn-raised btn-raised-slate px-4 py-2 text-xs"
                  >
                    Print Delivery Slip 📄
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedOrder(null)}
                  className="btn-raised btn-raised-neutral px-5 py-2 text-xs"
                >
                  Close Inspector
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: Product Review Modal */}
      {reviewedProduct && (() => {
        const allMediaUrls = Array.from(
          new Set([
            reviewedProduct.primaryImageUrl,
            ...(reviewedProduct.imageUrls || []),
            ...(reviewedProduct.variants?.flatMap((v) => [v.imageUrl, ...(v.imageUrls || [])]) || []),
          ])
        ).filter(Boolean) as string[];

        // Compute images visible based on currently selected variant
        const selectedVariant = reviewSelectedVariantId && reviewSelectedVariantId !== "ALL"
          ? reviewedProduct.variants?.find((v) => v.id === reviewSelectedVariantId)
          : null;

        const visibleMediaUrls = selectedVariant
          ? ((selectedVariant.imageUrls && selectedVariant.imageUrls.length > 0)
              ? selectedVariant.imageUrls
              : (selectedVariant.imageUrl ? [selectedVariant.imageUrl] : []))
          : allMediaUrls;

        const currentDisplayImage = reviewActiveImage && visibleMediaUrls.includes(reviewActiveImage)
          ? reviewActiveImage
          : (visibleMediaUrls[0] || allMediaUrls[0] || null);

        const currentAllowedZones = reviewedProduct.allowedDeliveryZones || [
          "ZONE_A",
          "ZONE_B",
          "ZONE_C",
          "ZONE_D",
          "ZONE_E",
        ];

        return (
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-[#040B1A]/75 backdrop-blur-sm p-4">
            <div className="w-full max-w-4xl rounded-2xl surface-card border border-theme p-6 space-y-6 shadow-2xl max-h-[92vh] overflow-y-auto">
              {/* Header */}
              <div className="flex items-center justify-between border-b border-theme pb-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] uppercase font-bold ink-accent tracking-wider block">
                      Product Editorial &amp; Studio Review
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        reviewedProduct.isPublished
                          ? "badge-success "
                          : "badge-warning "
                      }`}
                    >
                      {reviewedProduct.isPublished ? "Live Published" : "Draft (Unpublished)"}
                    </span>
                  </div>
                  <h3 className="font-bold text-xl ink-primary mt-0.5">
                    {reviewedProduct.name}
                  </h3>
                  <p className="text-xs ink-secondary">
                    Category: <span className="font-medium ink-primary">{reviewedProduct.category}</span>
                    {reviewedProduct.sku ? ` · SKU: ${reviewedProduct.sku}` : ""}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setReviewedProduct(null)}
                  className="px-3 py-1.5 rounded-lg border border-theme text-xs font-semibold ink-secondary hover:opacity-90 hover:surface-sub transition-colors"
                >
                  ✕ Close
                </button>
              </div>

              <div className="space-y-6 text-xs">
                {/* SECTION 1: PHOTO & VARIANT FINISH INSPECTION STUDIO */}
                <div className="space-y-3 p-4 rounded-2xl surface-inset border border-theme">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="font-bold text-sm ink-primary flex items-center gap-2">
                        <span>📸</span>
                        <span>High-Resolution Photo Gallery &amp; Variant Review</span>
                      </h4>
                      <p className="text-[11px] ink-secondary">
                        Inspect studio renders and finishes across all editions without publishing to the storefront.
                      </p>
                    </div>
                    {currentDisplayImage && (
                      <button
                        type="button"
                        onClick={() => setReviewImageZoom(true)}
                        className="px-2.5 py-1 rounded-lg surface-card border border-theme text-[11px] font-semibold ink-accent hover:surface-sub flex items-center gap-1.5 transition-colors shadow-2xs"
                      >
                        <span>🔍</span>
                        <span>Inspect Full-Screen</span>
                      </button>
                    )}
                  </div>

                  {/* Variant Selection Tabs directly above Gallery Viewport */}
                  {reviewedProduct.variants && reviewedProduct.variants.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 pb-1 pt-1">
                      <span className="text-[10px] uppercase font-bold ink-secondary tracking-wider shrink-0">
                        View By Variant:
                      </span>
                      <div className="inline-flex items-center gap-1 p-1 rounded-xl surface-sub border border-theme-strong shadow-2xs">
                        <button
                          type="button"
                          onClick={() => {
                            setReviewSelectedVariantId("ALL");
                            setReviewActiveImage(reviewedProduct.primaryImageUrl || allMediaUrls[0]);
                          }}
                          className={`px-3 py-1.5 rounded-lg text-xs transition-all shrink-0 flex items-center gap-1.5 cursor-pointer ${
                            reviewSelectedVariantId === "ALL" || !reviewSelectedVariantId
                              ? "surface-card ink-primary shadow-sm font-semibold border border-theme "
                              : "ink-secondary hover:opacity-90  surface-row-hover  font-medium border border-transparent"
                          }`}
                        >
                          <span>🖼️ All Views</span>
                          <span
                            className={`font-mono text-[10px] px-1.5 py-0.2 rounded-md ${
                              reviewSelectedVariantId === "ALL" || !reviewSelectedVariantId
                                ? "surface-sub ink-primary font-bold"
                                : "ink-secondary"
                            }`}
                          >
                            {allMediaUrls.length}
                          </span>
                        </button>
                        {reviewedProduct.variants.map((v) => {
                          const isSelected = reviewSelectedVariantId === v.id;
                          const vImgs = (v.imageUrls && v.imageUrls.length > 0) ? v.imageUrls : (v.imageUrl ? [v.imageUrl] : []);
                          return (
                            <button
                              key={v.id}
                              type="button"
                              onClick={() => {
                                const nextId = isSelected ? "ALL" : v.id;
                                setReviewSelectedVariantId(nextId);
                                if (nextId === "ALL") {
                                  setReviewActiveImage(reviewedProduct.primaryImageUrl || allMediaUrls[0]);
                                } else if (vImgs.length > 0) {
                                  setReviewActiveImage(vImgs[0]);
                                }
                              }}
                              className={`px-3 py-1.5 rounded-lg text-xs transition-all shrink-0 flex items-center gap-2 cursor-pointer ${
                                isSelected
                                  ? "surface-card ink-primary shadow-sm font-semibold border border-theme "
                                  : "ink-secondary hover:opacity-90  surface-row-hover  font-medium border border-transparent"
                              }`}
                            >
                              {v.imageUrl && (
                                <img src={v.imageUrl} alt="" className="h-4 w-4 rounded object-contain surface-sub shrink-0" />
                              )}
                              <span>{v.title}</span>
                              <span
                                className={`font-mono text-[10px] px-1.5 py-0.2 rounded-md ${
                                  isSelected
                                    ? "surface-sub ink-primary font-bold"
                                    : "ink-secondary"
                                }`}
                              >
                                {vImgs.length}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Main Large Viewport */}
                  <div className="relative w-full h-72 rounded-xl surface-inset border border-theme overflow-hidden flex items-center justify-center group shadow-xs">
                    {currentDisplayImage ? (
                      <img
                        src={currentDisplayImage}
                        alt={reviewedProduct.name}
                        onClick={() => setReviewImageZoom(true)}
                        className="h-full w-full object-contain p-4 cursor-zoom-in transition-transform duration-300 group-hover:scale-[1.02]"
                      />
                    ) : (
                      <div className="text-center p-6 space-y-2">
                        <span className="text-4xl block opacity-40">🖼️</span>
                        <p className="text-xs ink-muted">No digital assets registered for this piece yet.</p>
                      </div>
                    )}

                    {currentDisplayImage && (
                      <div className="absolute bottom-3 left-3 bg-[#040B1A]/85 backdrop-blur-md px-2.5 py-1 rounded-md text-[10px] text-[#F4EFE6] flex items-center gap-2 font-mono shadow-md">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                        <span className="truncate max-w-xs">{currentDisplayImage.split("/").pop()}</span>
                        {selectedVariant && (
                          <span className="text-[#E3C39D] font-sans font-medium">· {selectedVariant.title}</span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Thumbnail Row */}
                  {visibleMediaUrls.length > 1 && (
                    <div className="space-y-1.5 pt-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] uppercase font-bold ink-muted tracking-wider block">
                          {selectedVariant ? `${selectedVariant.title} Views` : "All Product Views"} ({visibleMediaUrls.length}):
                        </span>
                        {selectedVariant && (
                          <button
                            type="button"
                            onClick={() => {
                              setReviewSelectedVariantId("ALL");
                              setReviewActiveImage(allMediaUrls[0]);
                            }}
                            className="text-[10px] ink-accent hover:underline"
                          >
                            Show All Angles ({allMediaUrls.length}) ↗
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-2 overflow-x-auto pb-1">
                        {visibleMediaUrls.map((url, i) => {
                          const isSelected = currentDisplayImage === url;
                          return (
                            <button
                              key={i}
                              type="button"
                              onClick={() => setReviewActiveImage(url)}
                              className={`relative h-16 w-20 rounded-lg overflow-hidden border transition-all shrink-0 p-1 surface-inset  ${
                                isSelected
                                  ? "border-theme-strong  ring-2 ring-1 ring-current/25 E0B26E]/40"
                                  : "border-theme hover:border-theme-strong  opacity-80 hover:opacity-100"
                              }`}
                            >
                              <img src={url} alt={`Preview ${i + 1}`} className="h-full w-full object-contain" />
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Configured Editions / Variant Cards */}
                  {reviewedProduct.variants && reviewedProduct.variants.length > 0 && (
                    <div className="space-y-2 pt-2 border-t border-theme">
                      <span className="text-[10px] uppercase font-bold ink-accent tracking-wider block">
                        Browse Variant Editions &amp; Finishes ({reviewedProduct.variants.length}):
                      </span>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        {reviewedProduct.variants.map((v) => {
                          const isSelected = reviewSelectedVariantId === v.id;
                          const vImgs = (v.imageUrls && v.imageUrls.length > 0) ? v.imageUrls : (v.imageUrl ? [v.imageUrl] : []);
                          return (
                            <button
                              key={v.id}
                              type="button"
                              onClick={() => {
                                const nextId = isSelected ? "ALL" : v.id;
                                setReviewSelectedVariantId(nextId);
                                if (nextId === "ALL") {
                                  setReviewActiveImage(reviewedProduct.primaryImageUrl || allMediaUrls[0]);
                                } else if (vImgs.length > 0) {
                                  setReviewActiveImage(vImgs[0]);
                                }
                              }}
                              className={`p-3 rounded-xl border text-left transition-all flex items-start gap-3 w-full cursor-pointer ${
                                isSelected
                                  ? "surface-card border-l-4 border-l-amber-600/80 border-y border-r border-theme-strong shadow-xs"
                                  : "surface-inset  border-l-4 border-l-transparent border-y border-r border-theme  surface-row-hover "
                              }`}
                            >
                              {v.imageUrl ? (
                                <img
                                  src={v.imageUrl}
                                  alt={v.title}
                                  className="h-12 w-12 rounded-lg object-contain surface-sub border border-theme p-1 shrink-0"
                                />
                              ) : (
                                <div
                                  className="h-12 w-12 rounded-lg border border-theme flex items-center justify-center text-[10px] ink-primary font-bold shrink-0"
                                  style={{ backgroundColor: palette.thumbnailBg }}
                                >
                                  ED
                                </div>
                              )}
                              <div className="flex-1 min-w-0 space-y-0.5">
                                <div className="flex items-center justify-between gap-1">
                                  <strong className="text-xs ink-primary font-semibold truncate block">
                                    {v.title}
                                  </strong>
                                  <span className="font-mono text-xs font-bold ink-accent shrink-0">
                                    {formatPrice(v.priceRupees)}
                                  </span>
                                </div>
                                <span className="font-mono text-[10px] ink-secondary block">
                                  {v.sku}
                                </span>
                                {v.materialFinish && (
                                  <p className="text-[10px] ink-muted line-clamp-1">
                                    {v.materialFinish}
                                  </p>
                                )}
                                <div className="flex items-center gap-2 text-[10px] pt-0.5">
                                  <span className="ink-success font-semibold">
                                    {v.stock} in stock
                                  </span>
                                  {v.dimensions && (
                                    <span className="ink-muted truncate">
                                      · {v.dimensions}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* SECTION 2: DELIVERY ZONE LOGISTICS GOVERNANCE (ZONES A TO E) */}
                <div className="space-y-3 p-4 rounded-2xl surface-inset border border-theme">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                    <div>
                      <h4 className="font-bold text-sm ink-primary flex items-center gap-2">
                        <span>🚚</span>
                        <span>Delivery Zone Logistics Governance (Zones A – E)</span>
                      </h4>
                      <p className="text-[11px] ink-secondary">
                        Toggle allowed vs restricted dispatch zones for this piece. Controls patron checkout PIN validation.
                      </p>
                    </div>
                    <span className="text-[11px] font-mono ink-accent font-semibold">
                      {currentAllowedZones.length} of 5 Zones Active
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                    {DELIVERY_ZONES_CONFIG.map((z) => {
                      const isAllowed = currentAllowedZones.includes(z.code);
                      return (
                        <div
                          key={z.code}
                          onClick={() => handleToggleProductZone(reviewedProduct.id, z.code)}
                          className={`p-3 rounded-xl border transition-all cursor-pointer flex flex-col justify-between space-y-2.5 select-none ${
                            isAllowed
                              ? "surface-card border-theme-strong  shadow-2xs hover:border-theme-strong"
                              : "surface-sub  border-theme  opacity-75 hover:opacity-100"
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span
                              className={`h-6 w-6 rounded-lg text-xs font-bold font-mono flex items-center justify-center ${
                                isAllowed
                                  ? "bg-emerald-600 ink-primary shadow-2xs"
                                  : "bg-rose-600 ink-primary line-through"
                              }`}
                            >
                              {z.letter}
                            </span>
                            <span
                              className={`text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded ${
                                isAllowed
                                  ? "badge-success "
                                  : "badge-danger "
                              }`}
                            >
                              {isAllowed ? "Allowed ✓" : "Restricted ✕"}
                            </span>
                          </div>
                          <div>
                            <div className="font-semibold text-xs ink-primary">{z.name}</div>
                            <div className="text-[10px] ink-secondary leading-tight mt-0.5">
                              {z.label}
                            </div>
                          </div>
                          <p className="text-[9px] ink-muted leading-relaxed line-clamp-2">
                            {z.description}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                  <p className="text-[10px] ink-muted italic">
                    Note: Restricted zones automatically inform storefront clients entering destination PINs that white-glove transport is not available for this oversized/fragile article.
                  </p>
                </div>

                {/* SECTION 3: EDITORIAL & ARCHITECTURAL SPECS */}
                {(() => {
                  const activeWeightGrams = selectedVariant?.weightGrams ?? reviewedProduct.weightGrams;
                  const activeDimensions = selectedVariant?.dimensions || reviewedProduct.dimensions;
                  const activePackedWeightKg = selectedVariant?.weightGrams
                    ? Math.round((selectedVariant.weightGrams / 1000 + 0.4) * 10) / 10
                    : reviewedProduct.packedWeightKg;
                  const activePackedVolumetricKg = (selectedVariant?.weightGrams && reviewedProduct.weightGrams > 0)
                    ? Math.round(((selectedVariant.weightGrams / reviewedProduct.weightGrams) * reviewedProduct.packedVolumetricKg) * 10) / 10
                    : reviewedProduct.packedVolumetricKg;

                  return (
                    <div className="p-4 rounded-xl surface-inset border border-theme space-y-2.5">
                      <div className="flex items-center justify-between pb-2 border-b border-theme">
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] uppercase font-bold ink-accent tracking-wider block">
                            Architectural &amp; Engineering Specifications
                          </span>
                          {selectedVariant ? (
                            <span className="text-[10px] px-2 py-0.5 rounded-full badge-warning font-bold border border-theme-strong flex items-center gap-1">
                              <span>●</span>
                              <span>Edition: {selectedVariant.title}</span>
                            </span>
                          ) : (
                            <span className="text-[10px] px-2 py-0.5 rounded-full surface-sub ink-secondary font-semibold border border-theme-strong">
                              Product Master (All Variants)
                            </span>
                          )}
                        </div>
                        {selectedVariant && (
                          <button
                            type="button"
                            onClick={() => {
                              setReviewSelectedVariantId("ALL");
                              setReviewActiveImage(reviewedProduct.primaryImageUrl || allMediaUrls[0]);
                            }}
                            className="text-[10px] ink-accent hover:underline font-semibold cursor-pointer"
                          >
                            Reset to Master Specs ✕
                          </button>
                        )}
                      </div>

                      {selectedVariant && (
                        <div className="flex justify-between items-center surface-sub p-2.5 rounded-lg border border-theme">
                          <div>
                            <span className="ink-secondary block text-[9px] uppercase font-bold tracking-wider">
                              Configured Variant
                            </span>
                            <span className="ink-primary font-bold text-xs">{selectedVariant.title}</span>
                            {selectedVariant.materialFinish && (
                              <span className="text-[11px] ink-muted block">{selectedVariant.materialFinish}</span>
                            )}
                          </div>
                          <div className="text-right">
                            <span className="font-mono text-[11px] font-bold ink-accent block">{selectedVariant.sku}</span>
                            <span className="text-[10px] ink-success font-semibold">{selectedVariant.stock} in stock</span>
                          </div>
                        </div>
                      )}

                      <div className="flex justify-between">
                        <span className="ink-secondary">Purchase Mode:</span>
                        <span className="font-semibold ink-accent">{reviewedProduct.mode}</span>
                      </div>

                      <div className="flex justify-between items-center">
                        <span className="ink-secondary">Tax-Inclusive Price:</span>
                        <div className="flex items-center gap-2">
                          {selectedVariant ? (
                            <div className="flex items-center gap-2">
                              <span className="font-bold ink-primary font-mono text-sm">
                                {formatPrice(selectedVariant.priceRupees)}
                              </span>
                              <span className="text-[10px] px-1.5 py-0.2 rounded badge-success font-mono font-medium">
                                Exact Edition Price
                              </span>
                            </div>
                          ) : (
                            <div className="flex items-center gap-2">
                              <span className="font-semibold ink-primary">
                                {reviewedProduct.isVariablePrice && reviewedProduct.minPriceRupees
                                  ? `From ${formatPrice(reviewedProduct.minPriceRupees)}`
                                  : formatPrice(reviewedProduct.priceRupees)}
                              </span>
                              <span className="text-[9px] px-1.5 py-0.5 rounded badge-neutral font-mono">
                                Markdown Synced
                              </span>
                            </div>
                          )}
                        </div>
                      </div>

                      {reviewedProduct.subcategory && (
                        <div className="flex justify-between">
                          <span className="ink-secondary">Subcategory:</span>
                          <span className="ink-primary font-medium">{reviewedProduct.subcategory}</span>
                        </div>
                      )}
                      {reviewedProduct.productType && (
                        <div className="flex justify-between">
                          <span className="ink-secondary">Product Type:</span>
                          <span className="ink-accent font-mono">{reviewedProduct.productType}</span>
                        </div>
                      )}
                      <div className="flex justify-between">
                        <span className="ink-secondary">Dimensions:</span>
                        <span className="ink-primary font-mono font-medium">{activeDimensions}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="ink-secondary">Net Product Weight:</span>
                        <span className="ink-primary font-mono font-medium">{(activeWeightGrams / 1000).toFixed(2)} kg</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="ink-secondary">Packed Weight vs Volumetric:</span>
                        <span className="ink-primary font-mono">
                          {activePackedWeightKg} kg actual / {activePackedVolumetricKg} kg volumetric
                        </span>
                      </div>
                    </div>
                  );
                })()}

                {/* Editorial Description */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <div className="flex items-center gap-2">
                      <strong className="ink-secondary block">Editorial Description:</strong>
                      {selectedVariant?.description && (
                        <span className="text-[9px] px-1.5 py-0.2 rounded badge-warning font-semibold border border-theme-strong">
                          {selectedVariant.title} Spec
                        </span>
                      )}
                    </div>
                    <span className="text-[9px] px-1.5 py-0.5 rounded surface-sub ink-secondary font-mono border border-theme">
                      Architectural Spec (Markdown Source)
                    </span>
                  </div>
                  <p className="p-3 rounded-xl surface-inset border border-theme ink-primary leading-relaxed">
                    {selectedVariant?.description || reviewedProduct.fullDescription}
                  </p>
                </div>

                {/* Materials & Craft */}
                <div>
                  <strong className="ink-secondary block mb-1">Materials &amp; Fine Craft:</strong>
                  <div className="flex flex-wrap gap-2">
                    {selectedVariant?.materialFinish && (
                      <span className="px-2.5 py-1 rounded-lg badge-warning text-[11px] font-bold border border-theme-strong shadow-2xs">
                        ✦ {selectedVariant.materialFinish}
                      </span>
                    )}
                    {reviewedProduct.materials.map((mat, idx) => (
                      <span
                        key={idx}
                        className="px-2.5 py-1 rounded-lg surface-sub ink-primary text-[11px] font-medium border border-theme"
                      >
                        {mat}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Markdown Source Reference */}
                <div className="p-3 rounded-xl surface-sub border border-theme space-y-1">
                  <span className="text-[10px] uppercase font-bold ink-secondary tracking-wider block">
                    Markdown Source Reference (Architecture Spec)
                  </span>
                  <p className="font-mono text-[11px] ink-accent">{reviewedProduct.markdownFile}</p>
                  <p className="text-[11px] ink-secondary">{reviewedProduct.returnPolicy}</p>
                </div>
              </div>

              {/* Modal Footer */}
              <div className="flex justify-between items-center pt-3 border-t border-theme">
                <div className="flex items-center gap-3">
                  <a
                    href={getStorefrontUrl(`/product/${reviewedProduct.slug}`)}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs font-semibold ink-accent hover:underline flex items-center gap-1"
                  >
                    <span>Storefront PDP</span>
                    <span>↗</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      handleTogglePublish(reviewedProduct.id);
                      setReviewedProduct({
                        ...reviewedProduct,
                        isPublished: !reviewedProduct.isPublished,
                      });
                    }}
                    className={`btn-raised px-3 py-1.5 text-xs font-semibold ${
                      reviewedProduct.isPublished
                        ? "btn-raised-danger"
                        : "btn-raised-emerald"
                    }`}
                  >
                    {reviewedProduct.isPublished ? "Switch to Draft" : "Publish to Storefront"}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setReviewedProduct(null)}
                  className="btn-raised btn-raised-primary px-6 py-2 text-xs font-semibold"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* FULL-RESOLUTION LIGHTBOX ZOOM OVERLAY */}
      {reviewImageZoom && reviewActiveImage && (
        <div
          onClick={() => setReviewImageZoom(false)}
          role="dialog" aria-modal="true" className="fixed inset-0 z-[70] flex items-center justify-center bg-[#040B1A]/90 backdrop-blur-md p-6 cursor-zoom-out"
        >
          <div className="relative max-w-5xl max-h-[90vh] flex flex-col items-center">
            <img
              src={reviewActiveImage}
              alt="Full Resolution Inspection"
              className="max-h-[85vh] max-w-full object-contain rounded-xl shadow-2xl"
            />
            <div className="mt-3 flex items-center gap-3">
              <span className="text-xs ink-primary font-mono">
                {reviewActiveImage.split("/").pop()}
              </span>
              <button
                type="button"
                onClick={() => setReviewImageZoom(false)}
                className="btn-raised btn-raised-neutral px-3 py-1 text-xs font-semibold"
              >
                ✕ Close [Esc]
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: Customer Profile Inspector */}
      {selectedCustomer && (() => {
        const clientEmail = (selectedCustomer.email || "").toLowerCase().trim();
        const clientOrders = orders.filter((o) => (o.email || "").toLowerCase().trim() === clientEmail);
        const clientInquiries = inquiries.filter((i) => (i.email || "").toLowerCase().trim() === clientEmail);
        const clientProposals = proposals.filter((p) => (p.customerEmail || "").toLowerCase().trim() === clientEmail);
        const clientTickets = tickets.filter((t) => (t.email || "").toLowerCase().trim() === clientEmail);
        const ticketMessages = clientTickets.flatMap((t) =>
          t.messages.map((m) => ({
            id: m.id,
            customerEmail: t.email,
            sender: (m.sender === "STAFF" || (m.sender as string) === "STUDIO" ? "STUDIO" : "CUSTOMER") as "STUDIO" | "CUSTOMER",
            senderName: m.authorName,
            subject: `[${t.ticketNumber}] ${t.subject}`,
            body: m.text,
            channel: "EMAIL" as const,
            timestamp: m.timestamp,
            ticketId: t.id,
            ticketNumber: t.ticketNumber,
          }))
        );
        const directMessages = customerCommunications.filter(
          (m) =>
            m.customerEmail.toLowerCase().trim() === clientEmail &&
            !ticketMessages.some((tm) => tm.body.trim() === m.body.trim())
        );
        const allClientMessages = [...ticketMessages, ...directMessages];
        const clientMessages = allClientMessages;
        const spend = selectedCustomer.lifetimeSpendRupees || 0;
        const totalOrders = selectedCustomer.totalOrders || clientOrders.length;
        const isHighValue = spend >= tierThresholds.enterpriseRupees;
        const isPrime = spend >= tierThresholds.primeRupees && spend < tierThresholds.enterpriseRupees;
        const isStudio = totalOrders > 0 && spend < tierThresholds.primeRupees;

        return (
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-[#040B1A]/75 backdrop-blur-sm p-4">
            <div className="w-full max-w-2xl rounded-2xl surface-card border border-theme p-6 space-y-5 shadow-2xl max-h-[92vh] overflow-y-auto">
              {/* Header */}
              <div className="flex items-center justify-between border-b border-theme pb-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] uppercase font-bold ink-accent tracking-wider block">
                      Client Dossier &amp; Commercial History
                    </span>
                    <span
                      className={`px-2 py-0.2 rounded-full text-[9px] font-semibold border ${
                        isHighValue
                          ? "badge-warning border-amber-800"
                          : isPrime
                          ? "badge-success border-emerald-800"
                          : isStudio
                          ? "badge-info border-sky-800"
                          : "surface-sub ink-muted border-theme"
                      }`}
                    >
                      {isHighValue
                        ? "Enterprise (₹1L+)"
                        : isPrime
                        ? "Prime Patron"
                        : isStudio
                        ? "Studio Patron"
                        : "Registered Prospect"}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 mt-0.5">
                    <h3 className="font-semibold text-base ink-primary">{selectedCustomer.name}</h3>
                    <span className={`text-[9px] px-1.5 py-0.5 rounded font-semibold ${selectedCustomer.isRegistered === false ? "badge-warning" : "badge-info"}`}>
                      {selectedCustomer.isRegistered === false ? "Guest Checkout" : "Registered Account"}
                    </span>
                  </div>
                  <p className="text-xs ink-accent">{selectedCustomer.practiceOrStudio || "Private Patron"}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedCustomer(null)}
                  className="text-xs ink-secondary hover:opacity-90"
                >
                  ✕ Close
                </button>
              </div>

              {/* Dossier Tabs: Patron 360 Full Suite */}
              <div className="flex items-center gap-1.5 surface-inset p-1 rounded-xl border border-theme flex-wrap">
                <button
                  type="button"
                  onClick={() => setDossierTab("HISTORY")}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors flex items-center gap-2 ${
                    dossierTab === "HISTORY"
                      ? "btn-raised-primary shadow-xs font-bold"
                      : "ink-secondary hover:opacity-90"
                  }`}
                >
                  <span>📦 Consignments</span>
                  <span className="text-[10px] font-mono opacity-80">({clientOrders.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDossierTab("TICKETS")}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors flex items-center gap-2 ${
                    dossierTab === "TICKETS"
                      ? "btn-raised-primary shadow-xs font-bold"
                      : "ink-secondary hover:opacity-90"
                  }`}
                >
                  <span>💬 Support Care</span>
                  <span className="text-[10px] font-mono opacity-80">({clientTickets.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDossierTab("QUOTES")}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors flex items-center gap-2 ${
                    dossierTab === "QUOTES"
                      ? "btn-raised-primary shadow-xs font-bold"
                      : "ink-secondary hover:opacity-90"
                  }`}
                >
                  <span>📜 Quotes &amp; RFQs</span>
                  <span className="text-[10px] font-mono opacity-80">({clientInquiries.length + clientProposals.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDossierTab("COMMUNICATIONS")}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors flex items-center gap-2 ${
                    dossierTab === "COMMUNICATIONS"
                      ? "btn-raised-primary shadow-xs font-bold"
                      : "ink-secondary hover:opacity-90"
                  }`}
                >
                  <span>✉️ Communications Log</span>
                  <span className={`text-[10px] font-mono px-1.5 py-0.2 rounded ${
                    dossierTab === "COMMUNICATIONS" ? "surface-inset ink-accent" : "surface-card ink-accent"
                  }`}>
                    {clientMessages.length}
                  </span>
                </button>
              </div>

              {dossierTab === "HISTORY" ? (
                <>
              {/* 4 Stat Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center text-xs">
                <div className="p-3 rounded-xl surface-sub border border-theme">
                  <span className="text-[10px] ink-muted uppercase block font-bold">Consignments</span>
                  <strong className="text-base font-mono font-bold ink-primary mt-0.5 block">{totalOrders}</strong>
                </div>
                <div className="p-3 rounded-xl surface-sub border border-theme">
                  <span className="text-[10px] ink-muted uppercase block font-bold">Lifetime Spend</span>
                  <strong className="text-base font-mono font-bold ink-accent mt-0.5 block">{formatPrice(spend)}</strong>
                </div>
                <div className="p-3 rounded-xl surface-sub border border-theme">
                  <span className="text-[10px] ink-muted uppercase block font-bold">Avg Order Value</span>
                  <strong className="text-base font-mono font-bold ink-primary mt-0.5 block">
                    {totalOrders > 0 ? formatPrice(Math.round(spend / totalOrders)) : "—"}
                  </strong>
                </div>
                <div className="p-3 rounded-xl surface-sub border border-theme">
                  <span className="text-[10px] ink-muted uppercase block font-bold">Tax Compliance</span>
                  <strong className="text-xs font-mono font-bold ink-success mt-1 block">
                    {selectedCustomer.gstin ? "B2B GSTIN" : "Retail Patron"}
                  </strong>
                </div>
              </div>

              {/* Contact & Legal Tax Identity */}
              <div className="p-3.5 rounded-xl surface-inset border border-theme space-y-2 text-xs">
                <span className="text-[10px] uppercase font-bold ink-muted block tracking-wider">
                  Contact &amp; Legal Tax Identity
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <div>
                    <span className="ink-secondary text-[11px] block">Email Identifier:</span>
                    <span className="ink-primary font-mono font-semibold">
                      {selectedCustomer.email}{" "}
                      {selectedCustomer.emailVerified && (
                        <span className="text-[9px] ink-success font-sans ml-1">(Verified)</span>
                      )}
                    </span>
                  </div>
                  <div>
                    <span className="ink-secondary text-[11px] block">Mobile Phone:</span>
                    <span className="ink-primary font-semibold">{selectedCustomer.phone}</span>
                  </div>
                  <div>
                    <span className="ink-secondary text-[11px] block">GSTIN Tax ID:</span>
                    {selectedCustomer.gstin ? (
                      <span className="font-mono ink-success font-bold badge-success px-2 py-0.5 rounded text-[11px]">
                        {selectedCustomer.gstin}
                      </span>
                    ) : (
                      <span className="ink-muted">Retail Client (No GSTIN registered)</span>
                    )}
                  </div>
                  <div>
                    <span className="ink-secondary text-[11px] block">Primary Geography:</span>
                    <span className="ink-primary">
                      {selectedCustomer.city && selectedCustomer.city !== "—" ? `${selectedCustomer.city}, ` : ""}
                      {selectedCustomer.state && selectedCustomer.state !== "—" ? selectedCustomer.state : ""}
                      {selectedCustomer.pincode && selectedCustomer.pincode !== "—" ? ` (PIN ${selectedCustomer.pincode})` : ""}
                    </span>
                  </div>
                </div>
              </div>

              {/* Consignment History */}
              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] uppercase font-bold ink-muted tracking-wider block">
                    Consignment History ({clientOrders.length})
                  </span>
                  {clientOrders.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setOrderSearch(selectedCustomer.email);
                        setSelectedCustomer(null);
                        navigateTo("CONSIGNMENTS", "ORDERS");
                      }}
                      className="text-[11px] ink-accent hover:underline"
                    >
                      Filter all in Orders tab →
                    </button>
                  )}
                </div>

                {clientOrders.length === 0 ? (
                  <div className="p-3.5 rounded-xl surface-sub border border-theme text-center ink-muted text-xs">
                    No completed or active orders on record. Patron is currently in discovery / proposal phase.
                  </div>
                ) : (
                  <div className="rounded-xl border border-theme overflow-hidden surface-inset divide-y divide-theme">
                    {clientOrders.map((ord) => (
                      <div key={ord.id} className="p-3 flex items-center justify-between gap-3 text-xs hover:surface-sub transition-colors">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold ink-primary text-[12px]">{ord.orderNumber}</span>
                            <span
                              className={`px-1.5 py-0.2 rounded text-[9px] font-semibold border ${
                                ord.status === "DELIVERED"
                                  ? "badge-success border-emerald-800"
                                  : ord.status === "CANCELLED" || ord.status === "REFUNDED"
                                  ? "badge-danger border-rose-800"
                                  : ord.status === "DISPATCHED"
                                  ? "badge-info border-indigo-800"
                                  : "badge-warning border-amber-800"
                              }`}
                            >
                              {ord.status}
                            </span>
                            <span className="text-[9px] font-mono ink-secondary">
                              {ord.mode === "MADE_TO_ORDER" ? "MTO" : "Ready Stock"}
                            </span>
                          </div>
                          <p className="text-[11px] ink-muted mt-0.5">
                            {new Date(ord.placedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })} · {ord.items?.length || 1} line item(s)
                          </p>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <span className="font-mono font-bold ink-primary text-xs">{formatPrice(ord.totalAmountRupees)}</span>
                          <button
                            type="button"
                            onClick={() => setSelectedOrder(ord)}
                            className="px-2.5 py-1 rounded-lg surface-sub text-[11px] font-semibold ink-accent surface-row-hover border border-theme"
                            title="Inspect order details in-place"
                          >
                            Inspect ↗
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Associated Formal Proposals & Inquiries */}
              {(clientProposals.length > 0 || clientInquiries.length > 0) && (
                <div className="space-y-2 text-xs">
                  <span className="text-[10px] uppercase font-bold ink-muted tracking-wider block">
                    Associated Proposals &amp; Trade Inquiries ({clientProposals.length + clientInquiries.length})
                  </span>
                  <div className="rounded-xl border border-theme overflow-hidden surface-inset divide-y divide-theme">
                    {clientProposals.map((p) => {
                      const latestVer = p.versions?.[0];
                      const amt = latestVer ? Number(latestVer.quotedAmount) || 0 : 0;
                      return (
                        <div key={p.id} className="p-2.5 flex items-center justify-between gap-2 hover:surface-sub">
                          <div>
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono font-bold ink-primary text-[11px]">{p.quoteNumber}</span>
                              <span className="text-[9px] px-1.5 py-0.2 rounded badge-warning">
                                {p.status}
                              </span>
                            </div>
                            <span className="text-[10px] ink-muted">30-Day Locked Quotation</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold ink-primary text-xs">{formatPrice(amt)}</span>
                            <button
                              type="button"
                              onClick={() => setSelectedProposal(p)}
                              className="px-2 py-0.5 rounded surface-sub text-[10px] font-semibold ink-accent surface-row-hover"
                              title="Inspect 30-day proposal in-place"
                            >
                              Inspect ↗
                            </button>
                          </div>
                        </div>
                      );
                    })}
                    {clientInquiries.map((inq) => (
                      <div key={inq.id} className="p-2.5 flex items-center justify-between gap-2 hover:surface-sub">
                        <div>
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-bold ink-primary text-[11px]">{inq.inquiryNumber}</span>
                            <span className="text-[9px] px-1.5 py-0.2 rounded surface-sub ink-secondary">
                              {inq.status}
                            </span>
                          </div>
                          <span className="text-[10px] ink-muted line-clamp-1">{inq.specifications || "Bulk Architectural Inquiry"}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSelectedInquiry(inq)}
                          className="px-2 py-0.5 rounded surface-sub text-[10px] font-semibold ink-secondary hover:opacity-90"
                          title="Inspect architectural inquiry in-place"
                        >
                          Inspect ↗
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Saved Delivery Addresses */}
              {selectedCustomer.addresses && selectedCustomer.addresses.length > 0 && (
                <div className="space-y-2 text-xs">
                  <span className="text-[10px] uppercase font-bold ink-muted tracking-wider block">
                    Saved Delivery Addresses ({selectedCustomer.addresses.length})
                  </span>
                  <div className="p-3 rounded-xl surface-inset border border-theme space-y-2 max-h-36 overflow-y-auto">
                    {selectedCustomer.addresses.map((addr) => (
                      <div
                        key={addr.id}
                        className="text-[11px] ink-secondary border-t border-theme pt-2 first:border-t-0 first:pt-0"
                      >
                        <div className="flex justify-between font-semibold ink-primary">
                          <span>{addr.label} · {addr.fullName}</span>
                          {addr.isDefault && (
                            <span className="text-[9px] ink-success uppercase font-mono">Default</span>
                          )}
                        </div>
                        <p className="ink-secondary mt-0.5">
                          {addr.addressLine1}
                          {addr.addressLine2 ? `, ${addr.addressLine2}` : ""} — {addr.city}, {addr.state} (PIN {addr.pincode})
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Staff Internal Notes */}
              {selectedCustomer.notes && (
                <div className="p-3 rounded-xl surface-sub border border-theme text-xs">
                  <strong className="text-[11px] ink-secondary block mb-0.5 font-bold uppercase tracking-wider">
                    Staff Internal CRM Notes:
                  </strong>
                  <p className="ink-primary text-xs leading-relaxed">{selectedCustomer.notes}</p>
                </div>
              )}

                </>
              ) : dossierTab === "TICKETS" ? (
                <div className="space-y-3 text-xs">
                  <div className="flex items-center justify-between pb-1 border-b border-theme">
                    <span className="text-[10px] uppercase font-bold ink-secondary tracking-wider block">
                      Support Care Tickets for {selectedCustomer.name}
                    </span>
                    <span className="text-xs ink-accent font-mono font-bold">
                      {clientTickets.length} Total Records
                    </span>
                  </div>
                  {clientTickets.length === 0 ? (
                    <div className="p-6 text-center rounded-xl surface-inset border border-theme ink-muted">
                      No care or support tickets recorded for this patron.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {clientTickets.map((t) => (
                        <div key={t.id} className="p-3.5 rounded-xl surface-sub border border-theme space-y-2">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-bold ink-primary text-xs">{t.ticketNumber}</span>
                              <span className={`px-1.5 py-0.2 rounded text-[9px] font-bold border ${
                                t.status === "OPEN"
                                  ? "badge-danger border-rose-800"
                                  : t.status === "IN_PROGRESS"
                                  ? "badge-warning border-amber-800"
                                  : "badge-success border-emerald-800"
                              }`}>
                                {t.status}
                              </span>
                              <span className="text-[9px] px-1.5 py-0.2 rounded badge-neutral font-mono">
                                {t.category.replace(/_/g, " ")}
                              </span>
                            </div>
                            <span className="text-[10px] ink-muted font-mono">{t.createdAt}</span>
                          </div>
                          <p className="ink-primary font-medium">{t.subject}</p>
                          <div className="flex items-center justify-between pt-1 border-t border-theme text-[11px]">
                            <span className="ink-secondary">{t.messages.length} message(s) in thread</span>
                            <button
                              type="button"
                              onClick={() => setSelectedTicket(t)}
                              className="text-xs ink-accent hover:underline font-semibold flex items-center gap-1"
                            >
                              <span>Inspect Ticket Thread ↗</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : dossierTab === "QUOTES" ? (
                <div className="space-y-3 text-xs">
                  <div className="flex items-center justify-between pb-1 border-b border-theme">
                    <span className="text-[10px] uppercase font-bold ink-secondary tracking-wider block">
                      Trade RFQs &amp; Locked Proposals for {selectedCustomer.name}
                    </span>
                    <span className="text-xs ink-accent font-mono font-bold">
                      {clientInquiries.length + clientProposals.length} Total Records
                    </span>
                  </div>
                  {clientInquiries.length === 0 && clientProposals.length === 0 ? (
                    <div className="p-6 text-center rounded-xl surface-inset border border-theme ink-muted">
                      No RFQs or proposals formulated for this patron.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {clientProposals.map((p) => (
                        <div key={p.id} className="p-3.5 rounded-xl surface-sub border border-theme space-y-2">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-bold ink-primary text-xs">{p.quoteNumber}</span>
                              <span className={`px-1.5 py-0.2 rounded text-[9px] font-bold border ${
                                p.status === "ACCEPTED"
                                  ? "badge-success border-emerald-800"
                                  : p.status === "ISSUED"
                                  ? "badge-info border-sky-800"
                                  : "badge-warning border-amber-800"
                              }`}>
                                {p.status}
                              </span>
                            </div>
                            <span className="text-sm font-mono font-bold ink-accent">
                              {formatPrice(p.versions[p.versions.length - 1]?.quotedAmount || 0)}
                            </span>
                          </div>
                          <p className="ink-secondary">{p.projectSpecifications.slice(0, 140)}...</p>
                          <div className="flex items-center justify-between pt-1 border-t border-theme text-[11px]">
                            <span className="ink-muted">Expires: {p.expiresAt}</span>
                            <button
                              type="button"
                              onClick={() => setSelectedProposal(p)}
                              className="text-xs ink-accent hover:underline font-semibold flex items-center gap-1"
                            >
                              <span>Inspect 30-Day Quote ↗</span>
                            </button>
                          </div>
                        </div>
                      ))}
                      {clientInquiries.map((inq) => (
                        <div key={inq.id} className="p-3 rounded-xl surface-inset border border-theme space-y-1.5">
                          <div className="flex items-center justify-between">
                            <span className="font-mono ink-primary text-xs font-semibold">{inq.inquiryNumber || inq.id}</span>
                            <span className="text-[10px] ink-muted">{inq.submittedAt}</span>
                          </div>
                          <p className="ink-secondary">{inq.requestedEditions} &bull; {inq.quantityUnits} unit(s)</p>
                          <div className="flex items-center justify-between pt-1 border-t border-theme text-[11px]">
                            <span className="ink-warning font-semibold">{inq.status}</span>
                            <button
                              type="button"
                              onClick={() => setSelectedInquiry(inq)}
                              className="text-xs ink-accent hover:underline font-semibold"
                            >
                              Inspect RFQ ↗
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                /* Tab 4: Communications & Concierge Email Desk */
                <div className="space-y-4 text-xs">
                  {/* Notice Banner */}
                  <div className="p-3 rounded-xl surface-sub border border-theme flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <span className="text-base">✉️</span>
                      <div>
                        <span className="font-semibold ink-primary block">Concierge Email Desk</span>
                        <span className="text-[11px] ink-secondary">
                          Direct client communications to <span className="ink-primary font-mono">{selectedCustomer.email}</span>. Replies are logged automatically.
                        </span>
                      </div>
                    </div>
                    <span className="text-[10px] px-2 py-0.5 rounded badge-success font-mono">
                      SMTP Active
                    </span>
                  </div>

                  {/* Message History Timeline */}
                  <div className="space-y-2">
                    <span className="text-[10px] uppercase font-bold ink-muted tracking-wider block">
                      Communication History ({clientMessages.length})
                    </span>

                    {clientMessages.length === 0 ? (
                      <div className="p-4 rounded-xl surface-inset border border-theme text-center ink-muted">
                        No communications logged for this patron yet. Compose an email below to initiate correspondence.
                      </div>
                    ) : (
                      <div className="space-y-2.5 max-h-56 overflow-y-auto pr-1">
                        {clientMessages.map((msg) => {
                          const isStudio = msg.sender === "STUDIO";
                          return (
                            <div
                              key={msg.id}
                              className={`p-3 rounded-xl border space-y-1.5 ${
                                isStudio
                                  ? "surface-card border-theme-strong ml-4"
                                  : "surface-inset border-emerald-800/50 mr-4"
                              }`}
                            >
                              <div className="flex items-center justify-between text-[11px]">
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className={`px-1.5 py-0.2 rounded text-[9px] font-bold ${
                                      isStudio
                                        ? "btn-raised-primary shadow-xs"
                                        : "badge-success"
                                    }`}
                                  >
                                    {isStudio ? "Studio Concierge" : "Patron Inbound"}
                                  </span>
                                  <span className="font-semibold ink-primary">{msg.senderName}</span>
                                </div>
                                <span className="text-[10px] ink-muted font-mono">{msg.timestamp}</span>
                              </div>
                              <div className="font-semibold ink-primary text-[11px]">{msg.subject}</div>
                              <p className="ink-secondary text-[11px] leading-relaxed whitespace-pre-wrap">{msg.body}</p>
                              <div className="text-[9px] ink-muted flex items-center justify-between pt-1 border-t border-theme">
                                <span>Channel: {msg.channel} Dispatch</span>
                                <span>{isStudio ? "✓ Dispatched & Logged" : "✓ Inbound Received"}</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Compose Email Form */}
                  <div className="p-3.5 rounded-xl surface-inset border border-theme space-y-3">
                    <span className="text-[10px] uppercase font-bold ink-accent tracking-wider block">
                      Compose Email to Patron
                    </span>

                    {/* Quick Subject Templates */}
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[10px] ink-muted">Quick Templates:</span>
                      {[
                        "Bespoke Consignment Status Update",
                        "Hand-Rubbed Patina Finish Approval",
                        "Insured Freight & Site Crating Notice",
                        "Architectural Specification Query",
                      ].map((tmpl) => (
                        <button
                          key={tmpl}
                          type="button"
                          onClick={() => setComposeSubject(tmpl)}
                          className="px-2 py-0.5 rounded text-[10px] surface-card border border-theme ink-secondary hover:opacity-90 hover:border-theme-strong transition-colors"
                        >
                          {tmpl}
                        </button>
                      ))}
                    </div>

                    <div>
                      <input
                  aria-label="Email Subject Line..."
                  name="tav_email_subject_line_41"
                  id="tav-email-subject-line-41"
                        type="text"
                        placeholder="Email Subject Line..."
                        value={composeSubject}
                        onChange={(e) => setComposeSubject(e.target.value)}
                        className="input-theme w-full rounded-xl border px-3 py-1.5 text-xs"
                      />
                    </div>

                    <div>
                      <textarea
                  aria-label="composeBody"
                  name="tav_composebody_42"
                  id="tav-composebody-42"
                        rows={3}
                        placeholder={`Write message to ${selectedCustomer.name}...`}
                        value={composeBody}
                        onChange={(e) => setComposeBody(e.target.value)}
                        className="input-theme w-full rounded-xl border p-3 text-xs"
                      />
                    </div>

                    <div className="flex items-center justify-between">
                      <span className="text-[10px] ink-muted">
                        Recipient: <strong className="ink-primary font-mono">{selectedCustomer.email}</strong>
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          if (!composeBody.trim()) return;
                          const textBody = composeBody.trim();
                          const subjectText = composeSubject.trim() || "Studio Consignment Notice";
                          const timestampStr = new Date().toLocaleDateString("en-IN", {
                            day: "numeric",
                            month: "short",
                            year: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          }) + " IST";

                          const newMsg = {
                            id: `comm_${Date.now()}`,
                            customerEmail: clientEmail,
                            sender: "STUDIO" as const,
                            senderName: currentStaff.name || "Tavistra Studio Concierge",
                            subject: subjectText,
                            body: textBody,
                            channel: "EMAIL" as const,
                            timestamp: timestampStr,
                          };
                          setCustomerCommunications((prev) => [newMsg, ...prev]);
                          setComposeSubject("");
                          setComposeBody("");
                          setActionFeedback({
                            type: "success",
                            text: `Email dispatched to ${selectedCustomer.email}. Persisted to studio dispatch record.`,
                          });

                          // Persist to PostgreSQL backend via TicketMessage
                          try {
                            if (clientTickets.length > 0) {
                              await fetchJson(`/api/tickets/${clientTickets[0].id}/messages`, {
                                method: "POST",
                                headers: { "Content-Type": "application/json", "x-tavistra-admin": "true" },
                                body: JSON.stringify({
                                  sender: "STAFF",
                                  authorName: currentStaff.name || "Studio Concierge",
                                  text: textBody,
                                  status: "IN_PROGRESS",
                                }),
                              });
                            } else {
                              await fetchJson("/api/tickets", {
                                method: "POST",
                                headers: { "Content-Type": "application/json", "x-tavistra-admin": "true" },
                                body: JSON.stringify({
                                  name: selectedCustomer.name || "Patron",
                                  email: selectedCustomer.email,
                                  phone: selectedCustomer.phone !== "N/A" ? selectedCustomer.phone : "+91 98765 43210",
                                  subject: subjectText,
                                  category: "GENERAL_ASSISTANCE",
                                  priority: "NORMAL",
                                  message: textBody,
                                  isAdminDispatch: true,
                                  staffName: currentStaff.name,
                                  recaptchaToken: "ADMIN_BYPASS",
                                  termsAccepted: true,
                                }),
                              });
                            }
                            void syncBackendData();
                          } catch (err) {
                            console.warn("Failed to persist communication to ticket backend:", err);
                          }
                        }}
                        disabled={!composeBody.trim()}
                        className="px-4 py-2 rounded-xl btn-raised-primary shadow-xs text-xs font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        Dispatch Email to Patron →
                      </button>
                    </div>
                  </div>

                  {/* Simulate Inbound Reply Tool */}
                  <div className="p-3 rounded-xl surface-sub border border-theme space-y-2">
                    <span className="text-[10px] uppercase font-bold ink-muted tracking-wider block">
                      Record Inbound Patron Reply (Email Simulation &amp; Ingest)
                    </span>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[10px] ink-muted">Quick Replies:</span>
                      {[
                        "Thank you, our site supervisor is notified and will receive the crate.",
                        "Dimensions and finish sample approved. Please proceed with waxing.",
                        "Please confirm if transit insurance covers third-party unloading.",
                      ].map((qr) => (
                        <button
                          key={qr}
                          type="button"
                          onClick={async () => {
                            const newMsg = {
                              id: `comm_${Date.now()}`,
                              customerEmail: clientEmail,
                              sender: "CUSTOMER" as const,
                              senderName: selectedCustomer.name,
                              subject: composeSubject ? `Re: ${composeSubject}` : "Re: Studio Consignment",
                              body: qr,
                              channel: "EMAIL" as const,
                              timestamp: new Date().toLocaleDateString("en-IN", {
                                day: "numeric",
                                month: "short",
                                year: "numeric",
                                hour: "2-digit",
                                minute: "2-digit",
                              }),
                            };
                            setCustomerCommunications((prev) => [newMsg, ...prev]);
                            setActionFeedback({
                              type: "success",
                              text: `Inbound patron reply logged from ${selectedCustomer.email}.`,
                            });
                            try {
                              if (clientTickets.length > 0) {
                                await fetchJson(`/api/tickets/${clientTickets[0].id}/messages`, {
                                  method: "POST",
                                  headers: { "Content-Type": "application/json", "x-tavistra-admin": "true" },
                                  body: JSON.stringify({
                                    sender: "CUSTOMER",
                                    authorName: selectedCustomer.name || "Client",
                                    text: qr,
                                    status: "IN_PROGRESS",
                                  }),
                                });
                              } else {
                                await fetchJson("/api/tickets", {
                                  method: "POST",
                                  headers: { "Content-Type": "application/json", "x-tavistra-admin": "true" },
                                  body: JSON.stringify({
                                    name: selectedCustomer.name || "Patron",
                                    email: selectedCustomer.email,
                                    phone: selectedCustomer.phone !== "N/A" ? selectedCustomer.phone : "+91 98765 43210",
                                    subject: composeSubject ? `Re: ${composeSubject}` : "Re: Studio Consignment",
                                    category: "GENERAL_ASSISTANCE",
                                    priority: "NORMAL",
                                    message: qr,
                                    isAdminDispatch: true,
                                    recaptchaToken: "ADMIN_BYPASS",
                                    termsAccepted: true,
                                  }),
                                });
                              }
                              void syncBackendData();
                            } catch (err) {
                              console.warn("Failed to persist inbound patron reply:", err);
                            }
                          }}
                          className="px-2 py-0.5 rounded text-[10px] surface-inset border border-theme ink-success hover:surface-sub transition-colors"
                        >
                          "{qr.slice(0, 36)}..."
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-2 pt-1 border-t border-theme">
                      <input
                  aria-label="Or type custom inbound reply..."
                  name="tav_or_type_custom_inbound_reply_43"
                  id="tav-or-type-custom-inbound-reply-43"
                        type="text"
                        placeholder="Or type custom inbound reply..."
                        value={simulateReplyBody}
                        onChange={(e) => setSimulateReplyBody(e.target.value)}
                        className="input-theme flex-1 rounded-xl border px-3 py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          if (!simulateReplyBody.trim()) return;
                          const replyText = simulateReplyBody.trim();
                          const newMsg = {
                            id: `comm_${Date.now()}`,
                            customerEmail: clientEmail,
                            sender: "CUSTOMER" as const,
                            senderName: selectedCustomer.name,
                            subject: composeSubject ? `Re: ${composeSubject}` : "Re: Studio Consignment",
                            body: replyText,
                            channel: "EMAIL" as const,
                            timestamp: new Date().toLocaleDateString("en-IN", {
                              day: "numeric",
                              month: "short",
                              year: "numeric",
                              hour: "2-digit",
                              minute: "2-digit",
                            }),
                          };
                          setCustomerCommunications((prev) => [newMsg, ...prev]);
                          setSimulateReplyBody("");
                          setActionFeedback({
                            type: "success",
                            text: `Inbound patron reply logged from ${selectedCustomer.email}.`,
                          });
                          try {
                            if (clientTickets.length > 0) {
                              await fetchJson(`/api/tickets/${clientTickets[0].id}/messages`, {
                                method: "POST",
                                headers: { "Content-Type": "application/json", "x-tavistra-admin": "true" },
                                body: JSON.stringify({
                                  sender: "CUSTOMER",
                                  authorName: selectedCustomer.name || "Client",
                                  text: replyText,
                                  status: "IN_PROGRESS",
                                }),
                              });
                            } else {
                              await fetchJson("/api/tickets", {
                                method: "POST",
                                headers: { "Content-Type": "application/json", "x-tavistra-admin": "true" },
                                body: JSON.stringify({
                                  name: selectedCustomer.name || "Patron",
                                  email: selectedCustomer.email,
                                  phone: selectedCustomer.phone !== "N/A" ? selectedCustomer.phone : "+91 98765 43210",
                                  subject: composeSubject ? `Re: ${composeSubject}` : "Re: Studio Consignment",
                                  category: "GENERAL_ASSISTANCE",
                                  priority: "NORMAL",
                                  message: replyText,
                                  isAdminDispatch: true,
                                  recaptchaToken: "ADMIN_BYPASS",
                                  termsAccepted: true,
                                }),
                              });
                            }
                            void syncBackendData();
                          } catch (err) {
                            console.warn("Failed to persist custom inbound reply:", err);
                          }
                        }}
                        disabled={!simulateReplyBody.trim()}
                        className="px-3 py-1.5 rounded-xl badge-success text-xs font-semibold hover:bg-emerald-900 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        Record Custom Reply →
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Action Buttons */}
              <div className="flex items-center justify-between pt-2 border-t border-theme">
                <div>
                  {totalOrders > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setOrderSearch(selectedCustomer.email);
                        setSelectedCustomer(null);
                        navigateTo("CONSIGNMENTS", "ORDERS");
                      }}
                      className="px-3.5 py-2 rounded-xl surface-inset border border-theme text-xs font-semibold ink-success hover:surface-sub"
                    >
                      Filter Orders for {selectedCustomer.name} ↗
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedCustomer(null)}
                  className="px-4 py-2 rounded-xl surface-sub text-xs font-semibold ink-primary hover:surface-sub transition-colors"
                >
                  Close Dossier
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL: Configure Patron Tier Thresholds */}
      {isTierModalOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-[#040B1A]/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl surface-card border border-theme p-6 space-y-5 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-theme pb-3">
              <div>
                <h3 className="font-semibold text-base ink-primary">Configure Patron Tier Thresholds</h3>
                <p className="text-xs ink-secondary">Set minimum lifetime spend values for automatic tier categorization.</p>
              </div>
              <button
                type="button"
                onClick={() => setIsTierModalOpen(false)}
                className="text-xs ink-secondary hover:opacity-90"
              >
                ✕ Close
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const ent = Math.max(1000, Number(tempEnterprise) || 100000);
                const prime = Math.max(500, Number(tempPrime) || 25000);
                const updated = { enterpriseRupees: ent, primeRupees: prime };
                setTierThresholds(updated);
                try {
                  localStorage.setItem("tavistra_admin_tier_thresholds", JSON.stringify(updated));
                } catch {}
                setIsTierModalOpen(false);
                setActionFeedback({
                  type: "success",
                  text: `Updated tier thresholds: Enterprise min ${formatPrice(ent)}, Prime min ${formatPrice(prime)}`,
                });
              }}
              className="space-y-4 text-xs"
            >
              <div>
                <label htmlFor="tav-tempenterprise-44" className="ink-primary font-semibold block mb-1">
                  Enterprise Tier Minimum Spend (₹)
                </label>
                <input
                  aria-label="tempEnterprise"
                  name="tav_tempenterprise_44"
                  id="tav-tempenterprise-44"
                  type="number"
                  min="1000"
                  step="1000"
                  value={tempEnterprise}
                  onChange={(e) => setTempEnterprise(e.target.value)}
                  className="input-theme w-full rounded-xl border px-3.5 py-2 text-xs font-mono"
                  required
                />
                <span className="text-[10px] ink-muted mt-1 block">
                  Current: {formatPrice(Number(tempEnterprise) || 100000)}
                </span>
              </div>

              <div>
                <label htmlFor="tav-tempprime-45" className="ink-primary font-semibold block mb-1">
                  Prime Patron Minimum Spend (₹)
                </label>
                <input
                  aria-label="tempPrime"
                  name="tav_tempprime_45"
                  id="tav-tempprime-45"
                  type="number"
                  min="500"
                  step="500"
                  value={tempPrime}
                  onChange={(e) => setTempPrime(e.target.value)}
                  className="input-theme w-full rounded-xl border px-3.5 py-2 text-xs font-mono"
                  required
                />
                <span className="text-[10px] ink-muted mt-1 block">
                  Current: {formatPrice(Number(tempPrime) || 25000)}
                </span>
              </div>

              {/* Quick Preset Buttons */}
              <div className="space-y-1.5 pt-1">
                <span className="text-[10px] ink-muted uppercase font-bold block">Quick Presets:</span>
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => {
                      setTempEnterprise("100000");
                      setTempPrime("25000");
                    }}
                    className="px-2.5 py-1 rounded-lg surface-inset border border-theme text-[10px] ink-secondary hover:opacity-90"
                  >
                    Standard (₹1L / ₹25k)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTempEnterprise("200000");
                      setTempPrime("50000");
                    }}
                    className="px-2.5 py-1 rounded-lg surface-inset border border-theme text-[10px] ink-secondary hover:opacity-90"
                  >
                    High-End (₹2L / ₹50k)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTempEnterprise("50000");
                      setTempPrime("15000");
                    }}
                    className="px-2.5 py-1 rounded-lg surface-inset border border-theme text-[10px] ink-secondary hover:opacity-90"
                  >
                    Accessible (₹50k / ₹15k)
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-theme">
                <button
                  type="button"
                  onClick={() => setIsTierModalOpen(false)}
                  className="px-4 py-2 rounded-xl surface-sub text-xs font-semibold ink-secondary hover:opacity-90"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-raised btn-raised-primary px-5 py-2 rounded-xl text-xs font-semibold transition-colors"
                >
                  Save Thresholds
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: WORKSHOP QC INSPECTION & CUSTOMER TRANSPARENCY */}
      {qcOrderModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-[#040B1A]/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg rounded-2xl border border-theme surface-card p-6 space-y-5 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-theme pb-4">
              <div>
                <span className="text-[10px] uppercase font-bold tracking-wider ink-accent block">
                  Studio Workshop Quality Control
                </span>
                <h3 className="font-semibold ink-primary text-base">
                  QC Inspection & Customer Photo Upload
                </h3>
                <p className="text-xs ink-secondary">
                  Order: <strong className="font-mono ink-primary">{qcOrderModal.orderNumber}</strong> · Client: {qcOrderModal.customerName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setQcOrderModal(null)}
                className="ink-secondary hover:opacity-90 text-sm"
              >
                ✕
              </button>
            </div>

            <div className="space-y-4 text-xs">
              <div className="space-y-1.5">
                <label htmlFor="tav-e-g-hand-beveled-brass-edges-46" className="block ink-primary font-semibold">
                  Craftsman Quality Control Notes
                </label>
                <textarea
                  aria-label="e.g. Hand-beveled brass edges polished and verified. Clear coat baked."
                  name="tav_e_g_hand_beveled_brass_edges_46"
                  id="tav-e-g-hand-beveled-brass-edges-46"
                  rows={3}
                  placeholder="e.g. Hand-beveled brass edges polished and verified. Clear coat baked."
                  value={qcNotesInput}
                  onChange={(e) => setQcNotesInput(e.target.value)}
                  className="input-theme w-full rounded-xl border p-3 text-xs"
                />
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="block ink-primary font-semibold">
                    Workshop QC Photos
                  </span>
                  <span className="text-[10px] ink-secondary">
                    JPG, PNG, WebP up to 8MB per file
                  </span>
                </div>

                {/* Drag & Drop Upload Zone */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsQcDraggingOver(true);
                  }}
                  onDragLeave={() => setIsQcDraggingOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsQcDraggingOver(false);
                    if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
                      void handleQcFileUpload(e.dataTransfer.files);
                    }
                  }}
                  className={`p-5 rounded-xl border-2 border-dashed transition-all text-center space-y-2 select-none ${
                    isQcDraggingOver
                      ? "border-theme-strong badge-warm"
                      : "border-theme surface-inset hover:border-theme-strong"
                  }`}
                >
                  <div className="flex flex-col items-center justify-center gap-1.5 py-1">
                    <svg className="w-7 h-7 ink-accent" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                    </svg>
                    <p className="text-xs ink-secondary">
                      {isUploadingQc ? (
                        <span className="ink-accent font-semibold animate-pulse">Uploading photos to workshop storage...</span>
                      ) : (
                        <>
                          <span className="font-semibold ink-accent">Drag & drop workshop photos here</span> or{" "}
                          <label htmlFor="tav-input-file-47" className="inline-block cursor-pointer font-semibold underline ink-primary hover:opacity-90 transition-colors">
                            browse from computer
                            <input
                  name="tav_input_file_47"
                  id="tav-input-file-47"
                              type="file"
                              accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                              multiple
                              disabled={isUploadingQc}
                              onChange={(e) => {
                                const selected = e.target.files;
                                if (selected && selected.length > 0) {
                                  void handleQcFileUpload(selected);
                                }
                                e.target.value = "";
                              }}
                              className="hidden"
                            />
                          </label>
                        </>
                      )}
                    </p>
                    <p className="text-[10px] ink-muted">
                      Stored securely under /uploads/qc/{qcOrderModal.orderNumber}/ for customer verification
                    </p>
                  </div>
                </div>

                {qcUploadError && (
                  <div className="rounded-lg border border-red-800/70 bg-red-950/50 p-2.5 text-[11px] ink-danger">
                    {qcUploadError}
                  </div>
                )}

                {parseQcImagesList(qcImageInput).length > 0 && (
                  <div className="space-y-1.5">
                    <span className="text-[10px] uppercase font-semibold ink-secondary block">
                      Active Inspection Photos ({parseQcImagesList(qcImageInput).length})
                    </span>
                    <div className="grid grid-cols-3 gap-2">
                      {parseQcImagesList(qcImageInput).map((imgUrl, idx) => (
                        <div key={idx} className="relative group rounded-lg overflow-hidden border border-theme aspect-[16/10] surface-inset">
                          <img src={imgUrl} alt={`QC preview ${idx + 1}`} className="w-full h-full object-cover" />
                          <button
                            type="button"
                            onClick={() => {
                              const next = parseQcImagesList(qcImageInput).filter((_, i) => i !== idx);
                              setQcImageInput(next.join("\n"));
                            }}
                            className="absolute top-1 right-1 rounded bg-[#040B1A]/85 px-1.5 py-0.5 text-[10px] text-[#F4EFE6] opacity-90 hover:opacity-100"
                            title="Remove photo"
                          >
                            ✕
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="space-y-1">
                  <label htmlFor="tav-uploads-qc-tav-photo-1-jpg-1-48" className="block text-[10px] font-semibold uppercase tracking-wider ink-secondary">
                    Direct Photo URLs (One per line)
                  </label>
                  <textarea
                  aria-label="/uploads/qc/TAV-.../photo-1.jpg&#10;https://.../photo-2.jpg"
                  name="tav_uploads_qc_tav_photo_1_jpg_1_48"
                  id="tav-uploads-qc-tav-photo-1-jpg-1-48"
                    rows={2}
                    placeholder="/uploads/qc/TAV-.../photo-1.jpg&#10;https://.../photo-2.jpg"
                    value={qcImageInput}
                    onChange={(e) => setQcImageInput(e.target.value)}
                    className="input-theme w-full rounded-xl border p-2.5 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="p-3 rounded-xl surface-sub border border-theme text-[11px] ink-secondary">
                Financial Status: Verified Advance ₹{(Number(qcOrderModal.amountPaidRupees) || 0).toLocaleString("en-IN")} · Balance Due: ₹{(Number(qcOrderModal.balanceDueRupees) || 0).toLocaleString("en-IN")}.
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-theme">
              <button
                type="button"
                onClick={() => setQcOrderModal(null)}
                className="px-4 py-2 rounded-xl border border-theme text-xs ink-secondary hover:opacity-90"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveQc}
                className="btn-raised btn-raised-primary px-5 py-2 rounded-xl font-semibold text-xs transition-colors"
              >
                Publish QC Photos to Customer Portal
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Inspect Inquiry Brief & Scope (TAV-07) */}
      {selectedInquiry && (() => {
        const parsedItems =
          selectedInquiry.lineItems && selectedInquiry.lineItems.length > 0
            ? selectedInquiry.lineItems
            : parseInquiryLineItems(selectedInquiry.lineItemsJson, selectedInquiry.specifications);

        return (
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-[60] flex items-center justify-center bg-[#040B1A]/75 backdrop-blur-sm p-4">
            <div className="w-full max-w-2xl rounded-2xl surface-card border border-theme p-6 space-y-5 shadow-2xl max-h-[92vh] overflow-y-auto">
              <div className="flex items-center justify-between border-b border-theme pb-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] uppercase font-bold ink-accent tracking-wider block">
                      Architectural Inquiry Dossier
                    </span>
                    <span className="px-2 py-0.5 rounded text-[10px] font-mono surface-inset ink-secondary border border-theme">
                      {selectedInquiry.inquiryNumber || selectedInquiry.id}
                    </span>
                  </div>
                  <h3 className="font-semibold text-base ink-primary mt-0.5">
                    {selectedInquiry.clientName} {selectedInquiry.practiceOrStudio ? `· ${selectedInquiry.practiceOrStudio}` : ""}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedInquiry(null)}
                  className="text-xs ink-secondary hover:opacity-90"
                >
                  ✕ Close
                </button>
              </div>

              {/* Client & Destination Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-xl surface-inset border border-theme space-y-1">
                  <span className="text-[10px] uppercase font-bold ink-muted block">Client Contact</span>
                  <div className="font-semibold ink-primary">{selectedInquiry.clientName}</div>
                  <div className="ink-secondary">{selectedInquiry.email}</div>
                  <div className="ink-secondary">{selectedInquiry.phone || "No phone provided"}</div>
                </div>
                <div className="p-3 rounded-xl surface-inset border border-theme space-y-1">
                  <span className="text-[10px] uppercase font-bold ink-muted block">Destination &amp; Volumes</span>
                  <div className="font-semibold ink-primary">
                    {selectedInquiry.destinationCity} (PIN {selectedInquiry.destinationPincode})
                  </div>
                  <div className="ink-secondary font-mono font-bold">
                    Volume: {selectedInquiry.quantityUnits || 1} units requested
                  </div>
                  <div className="text-[11px] ink-accent">
                    Status: {selectedInquiry.status}
                  </div>
                </div>
              </div>

              {/* Scope & Brief */}
              <div className="space-y-1.5">
                <span className="text-xs font-semibold ink-primary block">Client Brief &amp; Specifications</span>
                <div className="p-3 rounded-xl surface-inset border border-theme text-xs ink-secondary whitespace-pre-wrap leading-relaxed">
                  {selectedInquiry.specifications || "No specifications attached."}
                </div>
              </div>

              {/* Parsed Line Items (if any) */}
              {parsedItems && parsedItems.length > 0 && (
                <div className="space-y-1.5">
                  <span className="text-xs font-semibold ink-primary block">Requested Line Items ({parsedItems.length})</span>
                  <div className="rounded-xl border border-theme overflow-hidden surface-inset">
                    <table className="w-full text-left text-xs">
                      <thead className="surface-sub text-[10px] uppercase ink-secondary border-b border-theme">
                        <tr>
                          <th className="py-2 px-3">Item Name</th>
                          <th className="py-2 px-3">Finish</th>
                          <th className="py-2 px-3 text-right">Qty</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-theme">
                        {parsedItems.map((it, idx) => (
                          <tr key={idx}>
                            <td className="py-2 px-3 ink-primary font-medium">{it.name}</td>
                            <td className="py-2 px-3 ink-secondary">{it.finish || "Standard Patina"}</td>
                            <td className="py-2 px-3 text-right font-mono ink-primary">{it.quantity}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Cross-Link Badges if exists */}
              {(selectedInquiry.quoteNumber || selectedInquiry.orderNumber) && (
                <div className="p-3 rounded-xl surface-sub border border-theme flex flex-wrap items-center gap-3 text-xs">
                  {selectedInquiry.quoteNumber && (
                    <div className="flex items-center gap-1.5">
                      <span className="ink-secondary">Linked Proposal:</span>
                      <button
                type="button"
                        onClick={() => {
                          const matched = proposals.find((p) => p.quoteNumber === selectedInquiry.quoteNumber);
                          if (matched) {
                            setSelectedProposal(matched);
                            setSelectedInquiry(null);
                          }
                        }}
                        className="px-2 py-0.5 rounded text-[10px] font-mono ink-warning bg-amber-950/80 border border-amber-800 hover:underline"
                      >
                        {selectedInquiry.quoteNumber} ↗
                      </button>
                    </div>
                  )}
                  {selectedInquiry.orderNumber && (
                    <div className="flex items-center gap-1.5">
                      <span className="ink-secondary">Converted Order:</span>
                      <button
                type="button"
                        onClick={() => {
                          const found = orders.find((o) => o.orderNumber === selectedInquiry.orderNumber);
                          if (found) {
                            setSelectedOrder(found);
                            navigateTo("CONSIGNMENTS", "ORDERS");
                            setSelectedInquiry(null);
                          }
                        }}
                        className="px-2 py-0.5 rounded text-[10px] font-mono ink-success badge-success px-2 py-0.5 rounded hover:underline"
                      >
                        {selectedInquiry.orderNumber} ↗
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Action Buttons */}
              <div className="flex items-center justify-end gap-3 pt-3 border-t border-theme">
                <button
                  type="button"
                  onClick={() => setSelectedInquiry(null)}
                  className="px-4 py-2 rounded-xl border border-theme text-xs ink-secondary hover:opacity-90"
                >
                  Close
                </button>
                {canCreateQuote && (
                  <button
                    type="button"
                    onClick={() => {
                      const inq = selectedInquiry;
                      setSelectedInquiry(null);
                      handleOpenProposalFromInquiry(inq);
                    }}
                    className="px-5 py-2 rounded-xl btn-raised-primary shadow-xs font-semibold text-xs transition-colors"
                  >
                    Issue 30-Day Proposal →
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL: Inspect Proposal Specifications & Line Items (TAV-07) */}
      {selectedProposal && (() => {
        const latestVer = selectedProposal.versions?.[0];
        let items: ProposalLineItemInput[] = [];
        if (latestVer?.lineItemsJson) {
          try {
            const parsed = JSON.parse(latestVer.lineItemsJson);
            if (Array.isArray(parsed) && parsed.length > 0) {
              items = parsed;
            }
          } catch {
            // Fallback
          }
        }
        const subtotal = items.reduce(
          (sum, it) => sum + (Number(it.quantity) || 1) * (Number(it.unitPriceRupees) || 0),
          0
        );
        const delivery = latestVer?.deliveryCharge ? Number(latestVer.deliveryCharge) : 0;
        const total = latestVer ? Number(latestVer.quotedAmount) : subtotal + delivery;
        const advance = latestVer ? Number(latestVer.advanceRequired) : Math.round(total * 0.25);
        const balance = total - advance;

        const isCancelled =
          selectedProposal.status === "SUPERSEDED" ||
          selectedProposal.linkedOrderStatus === "CANCELLED" ||
          selectedProposal.linkedOrderStatus === "REFUNDED";
        const isAccepted = selectedProposal.status === "ACCEPTED" && !isCancelled;
        const expiresMs = selectedProposal.expiresAt ? new Date(selectedProposal.expiresAt).getTime() : 0;
        const isExpired = selectedProposal.status === "EXPIRED" || (!isAccepted && !isCancelled && expiresMs > 0 && expiresMs < Date.now());
        const daysLeft = expiresMs > 0 ? Math.ceil((expiresMs - Date.now()) / (1000 * 60 * 60 * 24)) : null;

        return (
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-[60] flex items-center justify-center bg-[#040B1A]/75 backdrop-blur-sm p-4">
            <div className="w-full max-w-2xl rounded-2xl surface-card border border-theme p-6 space-y-5 shadow-2xl max-h-[92vh] overflow-y-auto">
              <div className="flex items-center justify-between border-b border-theme pb-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] uppercase font-bold ink-accent tracking-wider block">
                      30-Day Locked Quotation Dossier
                    </span>
                    <span className="px-2 py-0.5 rounded text-[10px] font-mono surface-inset ink-secondary border border-theme">
                      {selectedProposal.quoteNumber} (v{latestVer?.versionNumber || 1})
                    </span>
                  </div>
                  <h3 className="font-semibold text-base ink-primary mt-0.5">
                    {selectedProposal.customerName}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedProposal(null)}
                  className="text-xs ink-secondary hover:opacity-90"
                >
                  ✕ Close
                </button>
              </div>

              {/* Status & Clock Banner */}
              <div className="p-3.5 rounded-xl surface-sub border border-theme flex flex-wrap items-center justify-between gap-3 text-xs">
                <div>
                  <div className="text-[10px] uppercase ink-muted font-bold">Offer Validity &amp; Clock</div>
                  <div className="flex items-center gap-2 mt-0.5">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                        isCancelled
                          ? "badge-danger border-rose-800"
                          : isAccepted
                          ? "badge-success border-emerald-800"
                          : isExpired
                          ? "badge-danger border-rose-800"
                          : "badge-warning border-amber-800"
                      }`}
                    >
                      {isCancelled
                        ? "Accepted · Order Cancelled & Refunded"
                        : isAccepted
                        ? "Accepted by Patron"
                        : isExpired
                        ? "Offer Expired"
                        : daysLeft !== null
                        ? `${daysLeft} Days Remaining`
                        : "30-Day Window Active"}
                    </span>
                    {selectedProposal.expiresAt && (
                      <span className="ink-secondary text-[11px]">
                        Valid until {new Date(selectedProposal.expiresAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                      </span>
                    )}
                  </div>
                </div>

                <div className="text-right">
                  <div className="text-[10px] uppercase ink-muted font-bold">Estimated Lead Time</div>
                  <div className="font-mono ink-primary text-xs font-semibold mt-0.5">
                    {latestVer?.estimatedLeadDays ? `${Math.round(latestVer.estimatedLeadDays / 7)} Weeks (${latestVer.estimatedLeadDays} Days)` : "4–6 Weeks"}
                  </div>
                </div>
              </div>

              {/* Client & Destination Details */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-xl surface-inset border border-theme space-y-1">
                  <span className="text-[10px] uppercase font-bold ink-muted block">Client Contact</span>
                  <div className="font-semibold ink-primary">{selectedProposal.customerName}</div>
                  <div className="ink-secondary">{selectedProposal.customerEmail}</div>
                  <div className="ink-secondary">{selectedProposal.customerPhone || "No phone registered"}</div>
                </div>
                <div className="p-3 rounded-xl surface-inset border border-theme space-y-1">
                  <span className="text-[10px] uppercase font-bold ink-muted block">Delivery Pincode &amp; Dispatch</span>
                  <div className="font-semibold ink-primary font-mono">PIN {selectedProposal.deliveryPincode}</div>
                  <div className="ink-secondary">Insured architectural freight</div>
                  {selectedProposal.linkedOrderNumber && (
                    <div className="ink-success font-mono text-[11px] pt-0.5">
                      Order: {selectedProposal.linkedOrderNumber} ↗
                    </div>
                  )}
                </div>
              </div>

              {/* Itemized Line Items Table */}
              <div className="space-y-1.5">
                <span className="text-xs font-semibold ink-primary block">Quoted Specifications &amp; Line Items</span>
                <div className="rounded-xl border border-theme overflow-hidden surface-inset">
                  <table className="w-full text-left text-xs">
                    <thead className="surface-sub text-[10px] uppercase ink-secondary border-b border-theme">
                      <tr>
                        <th className="py-2.5 px-3">Item / Edition</th>
                        <th className="py-2.5 px-3">Finish / Patina</th>
                        <th className="py-2.5 px-3 text-right">Unit Price</th>
                        <th className="py-2.5 px-3 text-right">Qty</th>
                        <th className="py-2.5 px-3 text-right">Line Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-theme">
                      {items.map((it, idx) => {
                        const lineTotal = (Number(it.quantity) || 1) * (Number(it.unitPriceRupees) || 0);
                        return (
                          <tr key={idx} className="hover:surface-sub">
                            <td className="py-2.5 px-3 ink-primary font-medium">{it.name}</td>
                            <td className="py-2.5 px-3 ink-secondary">{it.finish || "Studio Hand-Crafted Patina"}</td>
                            <td className="py-2.5 px-3 text-right font-mono ink-primary">{formatPrice(Number(it.unitPriceRupees) || 0)}</td>
                            <td className="py-2.5 px-3 text-right font-mono ink-primary">{it.quantity}</td>
                            <td className="py-2.5 px-3 text-right font-mono ink-accent font-semibold">{formatPrice(lineTotal)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Financial Ledger Breakdown */}
              <div className="p-4 rounded-xl surface-inset border border-theme space-y-1.5 text-xs">
                <div className="flex justify-between ink-secondary">
                  <span>Items Subtotal:</span>
                  <span className="font-semibold ink-primary font-mono">{formatPrice(subtotal)}</span>
                </div>
                <div className="flex justify-between ink-secondary">
                  <span>Insured Crating &amp; Transport:</span>
                  <span className="font-semibold ink-primary font-mono">{delivery === 0 ? "Complimentary" : formatPrice(delivery)}</span>
                </div>
                <div className="flex justify-between ink-primary font-bold pt-1.5 border-t border-theme">
                  <span>Total Quoted Commitment:</span>
                  <span className="ink-accent font-mono text-sm">{formatPrice(total)}</span>
                </div>
                <div className="flex justify-between ink-accent font-semibold pt-1">
                  <span>25% Advance Required to Reserve Bench:</span>
                  <span className="font-mono">{formatPrice(advance)}</span>
                </div>
                <div className="flex justify-between ink-secondary">
                  <span>75% Final Balance Upon QC Sign-Off:</span>
                  <span className="font-mono">{formatPrice(balance)}</span>
                </div>
              </div>

              {/* Version History List (if revisions exist) */}
              {selectedProposal.versions && selectedProposal.versions.length > 1 && (
                <div className="space-y-1.5 text-xs">
                  <span className="text-[10px] uppercase font-bold ink-muted">Revision History</span>
                  <div className="flex flex-wrap gap-2">
                    {selectedProposal.versions.map((ver) => (
                      <span
                        key={ver.id}
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-mono border ${
                          ver.versionNumber === (latestVer?.versionNumber || 1)
                            ? "badge-warm ink-accent border-theme-strong"
                            : "surface-inset ink-secondary border-theme"
                        }`}
                      >
                        v{ver.versionNumber}: {formatPrice(Number(ver.quotedAmount))}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-theme">
                <button
                  type="button"
                  onClick={() => handleCopyQuoteLink(selectedProposal.quoteNumber)}
                  className={`px-3 py-2 rounded-xl text-xs font-semibold transition-all border ${
                    copiedQuoteNumber === selectedProposal.quoteNumber
                      ? "bg-emerald-900/50 border-emerald-600 ink-success"
                      : "surface-inset border-theme ink-primary hover:border-theme-strong"
                  }`}
                >
                  {copiedQuoteNumber === selectedProposal.quoteNumber ? "✓ Copied Proposal Link" : "Copy Quote Link"}
                </button>

                <div className="flex items-center gap-2">
                  <a
                    href={getStorefrontUrl(`/quote/${selectedProposal.quoteNumber}`)}
                    target="_blank"
                    rel="noreferrer"
                    className="px-4 py-2 rounded-xl surface-sub text-xs font-semibold ink-accent surface-row-hover"
                  >
                    Open Live Quote ↗
                  </a>
                  {!isAccepted && !isExpired && canCreateQuote && (
                    <button
                      type="button"
                      onClick={() => {
                        const p = selectedProposal;
                        setSelectedProposal(null);
                        handleOpenRevisionModal(p);
                      }}
                      className="px-4 py-2 rounded-xl btn-raised-primary shadow-xs font-semibold text-xs transition-colors"
                    >
                      + Issue Revision (v{(latestVer?.versionNumber || 1) + 1})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedProposal(null)}
                    className="px-4 py-2 rounded-xl border border-theme text-xs ink-secondary hover:opacity-90"
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL 5: Issue 30-Day Formal Architectural Proposal (TAV-07) */}
      {isProposalModalOpen && (() => {
        const itemsSubtotal = proposalForm.lineItems.reduce(
          (sum, it) => sum + (Number(it.quantity) || 1) * (Number(it.unitPriceRupees) || 0),
          0
        );
        const delivery = Math.max(0, Number(proposalForm.deliveryChargeRupees) || 0);
        const totalQuoted = itemsSubtotal + delivery;
        const advanceRequired = Math.round(totalQuoted * 0.25);
        const balanceDue = totalQuoted - advanceRequired;

        return (
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-[#040B1A]/75 backdrop-blur-sm p-4">
            <div className="w-full max-w-2xl rounded-2xl surface-card border border-theme p-6 space-y-5 shadow-2xl max-h-[92vh] overflow-y-auto">
              <div className="flex items-center justify-between border-b border-theme pb-3">
                <div>
                  <span className="text-[10px] uppercase font-bold ink-accent tracking-wider block">
                    Commercial Offer Engine · TAV-07
                  </span>
                  <h3 className="font-semibold text-base ink-primary">Issue 30-Day Locked Architectural Proposal</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setIsProposalModalOpen(false)}
                  className="text-xs ink-secondary hover:opacity-90"
                >
                  ✕ Close
                </button>
              </div>

              <form onSubmit={handleCreateProposal} className="space-y-5 text-xs">
                {/* Client Identifiers */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label htmlFor="tav-proposalform-customername-49" className="ink-primary font-semibold">Client Legal Name *</label>
                    <input
                  aria-label="proposalForm.customerName"
                  name="tav_proposalform_customername_49"
                  id="tav-proposalform-customername-49"
                      type="text"
                      required
                      value={proposalForm.customerName}
                      onChange={(e) => setProposalForm({ ...proposalForm, customerName: e.target.value })}
                      className="input-theme w-full rounded-xl border p-2.5"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="tav-proposalform-customeremail-50" className="ink-primary font-semibold">Client Email (Proposal Destination) *</label>
                    <input
                  aria-label="proposalForm.customerEmail"
                  name="tav_proposalform_customeremail_50"
                  id="tav-proposalform-customeremail-50"
                      type="email"
                      required
                      value={proposalForm.customerEmail}
                      onChange={(e) => setProposalForm({ ...proposalForm, customerEmail: e.target.value })}
                      className="input-theme w-full rounded-xl border p-2.5"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label htmlFor="tav-proposalform-customerphone-51" className="ink-primary font-semibold">Client Contact Phone</label>
                    <input
                  aria-label="proposalForm.customerPhone"
                  name="tav_proposalform_customerphone_51"
                  id="tav-proposalform-customerphone-51"
                      type="text"
                      value={proposalForm.customerPhone}
                      onChange={(e) => setProposalForm({ ...proposalForm, customerPhone: e.target.value })}
                      className="input-theme w-full rounded-xl border p-2.5"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="tav-proposalform-deliverypincode-52" className="ink-primary font-semibold">Destination Delivery PIN (6-Digit) *</label>
                    <input
                  aria-label="proposalForm.deliveryPincode"
                  name="tav_proposalform_deliverypincode_52"
                  id="tav-proposalform-deliverypincode-52"
                      type="text"
                      required
                      maxLength={6}
                      value={proposalForm.deliveryPincode}
                      onChange={(e) => setProposalForm({ ...proposalForm, deliveryPincode: e.target.value.replace(/\D/g, "") })}
                      className="input-theme w-full rounded-xl border p-2.5 font-mono"
                    />
                  </div>
                </div>

                {/* Bespoke Line Items Editor */}
                <div className="space-y-3 pt-2 border-t border-theme">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="font-semibold ink-primary">Bespoke Architectural Line Items ({proposalForm.lineItems.length})</h4>
                      <p className="text-[11px] ink-secondary">Add individual custom editions, materials, and artisan finish specifications.</p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setProposalForm({
                          ...proposalForm,
                          lineItems: [
                            ...proposalForm.lineItems,
                            { name: "Additional Bespoke Piece", finish: "Hand-crafted studio patina", quantity: 1, unitPriceRupees: 25000 },
                          ],
                        })
                      }
                      className="px-3 py-1 rounded-lg surface-sub ink-accent hover:surface-sub text-xs font-semibold"
                    >
                      + Add Line Item
                    </button>
                  </div>

                  <div className="space-y-2">
                    {proposalForm.lineItems.map((item, idx) => (
                      <div key={idx} className="p-3 rounded-xl surface-inset border border-theme grid grid-cols-12 gap-2 items-center">
                        <div className="col-span-12 sm:col-span-5 space-y-1">
                          <label htmlFor={`proposal-item-name-${idx}`} className="text-[10px] ink-secondary font-semibold uppercase">Item Name / Edition</label>
                          <input
                            aria-label={`Item Name ${idx + 1}`}
                            name={`proposalItemName_${idx}`}
                            id={`proposal-item-name-${idx}`}
                            type="text"
                            required
                            placeholder="e.g. Monolith Console Table"
                            value={item.name}
                            onChange={(e) => {
                              const next = [...proposalForm.lineItems];
                              next[idx].name = e.target.value;
                              setProposalForm({ ...proposalForm, lineItems: next });
                            }}
                            className="input-theme w-full rounded-lg border p-1.5 text-xs"
                          />
                        </div>
                        <div className="col-span-12 sm:col-span-3 space-y-1">
                          <label htmlFor={`proposal-item-finish-${idx}`} className="text-[10px] ink-secondary font-semibold uppercase">Finish / Patina</label>
                          <input
                            aria-label={`Finish ${idx + 1}`}
                            name={`proposalItemFinish_${idx}`}
                            id={`proposal-item-finish-${idx}`}
                            type="text"
                            placeholder="e.g. Antiqued Brass"
                            value={item.finish}
                            onChange={(e) => {
                              const next = [...proposalForm.lineItems];
                              next[idx].finish = e.target.value;
                              setProposalForm({ ...proposalForm, lineItems: next });
                            }}
                            className="input-theme w-full rounded-lg border p-1.5 text-xs"
                          />
                        </div>
                        <div className="col-span-4 sm:col-span-1 space-y-1">
                          <label htmlFor={`proposal-item-qty-${idx}`} className="text-[10px] ink-secondary font-semibold uppercase">Qty</label>
                          <input
                            aria-label={`Quantity ${idx + 1}`}
                            name={`proposalItemQty_${idx}`}
                            id={`proposal-item-qty-${idx}`}
                            type="number"
                            min="1"
                            value={item.quantity}
                            onChange={(e) => {
                              const next = [...proposalForm.lineItems];
                              next[idx].quantity = Math.max(1, Number(e.target.value));
                              setProposalForm({ ...proposalForm, lineItems: next });
                            }}
                            className="input-theme w-full rounded-lg border p-1.5 text-xs text-center font-bold"
                          />
                        </div>
                        <div className="col-span-6 sm:col-span-2 space-y-1">
                          <label htmlFor={`proposal-item-rate-${idx}`} className="text-[10px] ink-secondary font-semibold uppercase">Rate (₹)</label>
                          <input
                            aria-label={`Rate ${idx + 1}`}
                            name={`proposalItemRate_${idx}`}
                            id={`proposal-item-rate-${idx}`}
                            type="number"
                            min="1"
                            value={item.unitPriceRupees}
                            onChange={(e) => {
                              const next = [...proposalForm.lineItems];
                              next[idx].unitPriceRupees = Math.max(0, Number(e.target.value));
                              setProposalForm({ ...proposalForm, lineItems: next });
                            }}
                            className="input-theme w-full rounded-lg border p-1.5 text-xs font-mono"
                          />
                        </div>
                        <div className="col-span-2 sm:col-span-1 flex justify-end pt-4">
                          {proposalForm.lineItems.length > 1 && (
                            <button
                              type="button"
                              onClick={() => {
                                const next = proposalForm.lineItems.filter((_, i) => i !== idx);
                                setProposalForm({ ...proposalForm, lineItems: next });
                              }}
                              className="ink-danger hover:ink-danger text-xs px-2 py-1"
                              title="Remove Line Item"
                            >
                              ✕
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Delivery & Production Lead Time */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-theme">
                  <div className="space-y-1">
                    <label htmlFor="tav-proposalform-deliverycharger-57" className="ink-primary font-semibold">Custom Insured Wooden Crating &amp; Freight (₹)</label>
                    <input
                  aria-label="proposalForm.deliveryChargeRupees"
                  name="tav_proposalform_deliverycharger_57"
                  id="tav-proposalform-deliverycharger-57"
                      type="number"
                      min="0"
                      step="500"
                      value={proposalForm.deliveryChargeRupees}
                      onChange={(e) => setProposalForm({ ...proposalForm, deliveryChargeRupees: Math.max(0, Number(e.target.value)) })}
                      className="input-theme w-full rounded-xl border p-2.5 font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="tav-proposalform-estimatedleadwe-58" className="ink-primary font-semibold">Workshop Production Lead Time (Weeks)</label>
                    <input
                  aria-label="proposalForm.estimatedLeadWeeks"
                  name="tav_proposalform_estimatedleadwe_58"
                  id="tav-proposalform-estimatedleadwe-58"
                      type="number"
                      min="1"
                      max="30"
                      required
                      value={proposalForm.estimatedLeadWeeks}
                      onChange={(e) => setProposalForm({ ...proposalForm, estimatedLeadWeeks: Math.max(1, Number(e.target.value)) })}
                      className="input-theme w-full rounded-xl border p-2.5"
                    />
                  </div>
                </div>

                {/* Scope & Notes */}
                <div className="space-y-1">
                  <label htmlFor="tav-proposalform-notes-59" className="ink-primary font-semibold">Project Scope &amp; Special Client Instructions</label>
                  <textarea
                  aria-label="proposalForm.notes"
                  name="tav_proposalform_notes_59"
                  id="tav-proposalform-notes-59"
                    rows={3}
                    value={proposalForm.notes}
                    onChange={(e) => setProposalForm({ ...proposalForm, notes: e.target.value })}
                    className="input-theme w-full rounded-xl border p-2.5 font-mono text-[11px]"
                  />
                </div>

                {/* Computed Ledger Breakdown */}
                <div className="p-4 rounded-xl surface-inset border border-theme space-y-1.5">
                  <div className="flex justify-between ink-secondary">
                    <span>Items Subtotal:</span>
                    <span className="font-semibold ink-primary">{formatPrice(itemsSubtotal)}</span>
                  </div>
                  <div className="flex justify-between ink-secondary">
                    <span>Insured Crating &amp; Transport:</span>
                    <span className="font-semibold ink-primary">{delivery === 0 ? "Complimentary" : formatPrice(delivery)}</span>
                  </div>
                  <div className="flex justify-between ink-primary font-bold pt-1.5 border-t border-theme">
                    <span>Total Quoted Value (Tax-Inclusive):</span>
                    <span className="ink-accent">{formatPrice(totalQuoted)}</span>
                  </div>
                  <div className="flex justify-between ink-accent font-semibold pt-1">
                    <span>25% Production Advance Required:</span>
                    <span>{formatPrice(advanceRequired)}</span>
                  </div>
                  <div className="flex justify-between ink-secondary">
                    <span>75% Final Balance (Due post-QC before dispatch):</span>
                    <span>{formatPrice(balanceDue)}</span>
                  </div>
                  <div className="pt-2 text-[10px] ink-secondary border-t border-theme">
                    ⏳ <strong>TAV-07 Clock Lock:</strong> Automatically valid for 30 calendar days from issuance.
                  </div>
                </div>

                <div className="flex items-center justify-end gap-3 pt-3 border-t border-theme">
                  <button
                    type="button"
                    onClick={() => setIsProposalModalOpen(false)}
                    className="px-4 py-2 rounded-xl border border-theme text-xs ink-secondary hover:opacity-90"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmittingProposal || totalQuoted <= 0}
                    className="btn-raised btn-raised-primary px-5 py-2 rounded-xl font-semibold text-xs transition-colors disabled:opacity-50"
                  >
                    {isSubmittingProposal ? "Dispatching Proposal..." : `Issue 30-Day Proposal (${formatPrice(totalQuoted)})`}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* MODAL 5B: Issue Proposal Revision (N+1) with Preserved 30-Day Clock (QOT-05) */}
      {isRevisionModalOpen && revisionQuote && (() => {
        const itemsSubtotal = revisionForm.lineItems.reduce(
          (sum, it) => sum + (Number(it.quantity) || 1) * (Number(it.unitPriceRupees) || 0),
          0
        );
        const delivery = Math.max(0, Number(revisionForm.deliveryChargeRupees) || 0);
        const totalQuoted = itemsSubtotal + delivery;
        const advanceRequired = Math.round(totalQuoted * 0.25);
        const balanceDue = totalQuoted - advanceRequired;
        const nextVer = (revisionQuote.versions?.[0]?.versionNumber || 1) + 1;

        return (
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-[#040B1A]/75 backdrop-blur-sm p-4">
            <div className="w-full max-w-2xl rounded-2xl surface-card border border-theme p-6 space-y-5 shadow-2xl max-h-[92vh] overflow-y-auto">
              <div className="flex items-center justify-between border-b border-theme pb-3">
                <div>
                  <span className="text-[10px] uppercase font-bold ink-accent tracking-wider block">
                    Offer Revision Engine · TAV-07
                  </span>
                  <h3 className="font-semibold text-base ink-primary">
                    Issue Proposal Revision V{nextVer} for {revisionQuote.quoteNumber}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIsRevisionModalOpen(false);
                    setRevisionQuote(null);
                  }}
                  className="text-xs ink-secondary hover:opacity-90"
                >
                  ✕ Close
                </button>
              </div>

              {/* TAV-07 Clock Immutability Banner */}
              <div className="p-3 rounded-xl badge-warning text-xs space-y-1">
                <strong>CRITICAL (TAV-07 Policy):</strong> Revisions update bespoke specifications or pricing but{" "}
                <strong>strictly preserve the original 30-day offer clock</strong>. This quotation expires on{" "}
                <strong>
                  {new Date(revisionQuote.expiresAt).toLocaleDateString("en-IN", {
                    day: "numeric",
                    month: "long",
                    year: "numeric",
                    timeZone: "Asia/Kolkata",
                  })}
                </strong>{" "}
                (no extension).
              </div>

              <form onSubmit={handleCreateRevision} className="space-y-5 text-xs">
                {/* Client Reference Summary */}
                <div className="p-3 rounded-xl surface-inset border border-theme flex flex-wrap justify-between gap-2 ink-secondary">
                  <span>Client: <strong className="ink-primary">{revisionQuote.customerName}</strong></span>
                  <span>Email: <strong className="ink-primary">{revisionQuote.customerEmail}</strong></span>
                  <span>Destination: <strong className="ink-primary font-mono">PIN {revisionQuote.deliveryPincode}</strong></span>
                </div>

                {/* Line Items Editor */}
                <div className="space-y-3 pt-2 border-t border-theme">
                  <div className="flex items-center justify-between">
                    <h4 className="font-semibold ink-primary">Revised Line Items ({revisionForm.lineItems.length})</h4>
                    <button
                      type="button"
                      onClick={() =>
                        setRevisionForm({
                          ...revisionForm,
                          lineItems: [
                            ...revisionForm.lineItems,
                            { name: "Additional Bespoke Piece", finish: "Hand-crafted patina", quantity: 1, unitPriceRupees: 25000 },
                          ],
                        })
                      }
                      className="px-3 py-1 rounded-lg surface-sub ink-accent hover:surface-sub text-xs font-semibold"
                    >
                      + Add Line Item
                    </button>
                  </div>

                  <div className="space-y-2">
                    {revisionForm.lineItems.map((item, idx) => (
                      <div key={idx} className="p-3 rounded-xl surface-inset border border-theme grid grid-cols-12 gap-2 items-center">
                        <div className="col-span-12 sm:col-span-5 space-y-1">
                          <label htmlFor="tav-item-name-60" className="text-[10px] ink-secondary font-semibold uppercase">Item Name</label>
                          <input
                  aria-label="item.name"
                  name="tav_item_name_60"
                  id="tav-item-name-60"
                            type="text"
                            required
                            value={item.name}
                            onChange={(e) => {
                              const next = [...revisionForm.lineItems];
                              next[idx].name = e.target.value;
                              setRevisionForm({ ...revisionForm, lineItems: next });
                            }}
                            className="input-theme w-full rounded-lg border p-1.5 text-xs"
                          />
                        </div>
                        <div className="col-span-12 sm:col-span-3 space-y-1">
                          <label htmlFor="tav-item-finish-61" className="text-[10px] ink-secondary font-semibold uppercase">Finish</label>
                          <input
                  aria-label="item.finish"
                  name="tav_item_finish_61"
                  id="tav-item-finish-61"
                            type="text"
                            value={item.finish}
                            onChange={(e) => {
                              const next = [...revisionForm.lineItems];
                              next[idx].finish = e.target.value;
                              setRevisionForm({ ...revisionForm, lineItems: next });
                            }}
                            className="input-theme w-full rounded-lg border p-1.5 text-xs"
                          />
                        </div>
                        <div className="col-span-4 sm:col-span-1 space-y-1">
                          <label htmlFor="tav-item-quantity-62" className="text-[10px] ink-secondary font-semibold uppercase">Qty</label>
                          <input
                  aria-label="item.quantity"
                  name="tav_item_quantity_62"
                  id="tav-item-quantity-62"
                            type="number"
                            min="1"
                            value={item.quantity}
                            onChange={(e) => {
                              const next = [...revisionForm.lineItems];
                              next[idx].quantity = Math.max(1, Number(e.target.value));
                              setRevisionForm({ ...revisionForm, lineItems: next });
                            }}
                            className="input-theme w-full rounded-lg border p-1.5 text-xs text-center font-bold"
                          />
                        </div>
                        <div className="col-span-6 sm:col-span-2 space-y-1">
                          <label htmlFor="tav-item-unitpricerupees-63" className="text-[10px] ink-secondary font-semibold uppercase">Rate (₹)</label>
                          <input
                  aria-label="item.unitPriceRupees"
                  name="tav_item_unitpricerupees_63"
                  id="tav-item-unitpricerupees-63"
                            type="number"
                            min="1"
                            value={item.unitPriceRupees}
                            onChange={(e) => {
                              const next = [...revisionForm.lineItems];
                              next[idx].unitPriceRupees = Math.max(0, Number(e.target.value));
                              setRevisionForm({ ...revisionForm, lineItems: next });
                            }}
                            className="input-theme w-full rounded-lg border p-1.5 text-xs font-mono"
                          />
                        </div>
                        <div className="col-span-2 sm:col-span-1 flex justify-end pt-4">
                          {revisionForm.lineItems.length > 1 && (
                            <button
                              type="button"
                              onClick={() => {
                                const next = revisionForm.lineItems.filter((_, i) => i !== idx);
                                setRevisionForm({ ...revisionForm, lineItems: next });
                              }}
                              className="ink-danger hover:ink-danger text-xs px-2 py-1"
                            >
                              ✕
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Delivery & Production Lead Time */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-theme">
                  <div className="space-y-1">
                    <label htmlFor="tav-revisionform-deliverycharger-64" className="ink-primary font-semibold">Custom Insured Freight (₹)</label>
                    <input
                  aria-label="revisionForm.deliveryChargeRupees"
                  name="tav_revisionform_deliverycharger_64"
                  id="tav-revisionform-deliverycharger-64"
                      type="number"
                      min="0"
                      step="500"
                      value={revisionForm.deliveryChargeRupees}
                      onChange={(e) => setRevisionForm({ ...revisionForm, deliveryChargeRupees: Math.max(0, Number(e.target.value)) })}
                      className="input-theme w-full rounded-xl border p-2.5 font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="tav-revisionform-estimatedleadwe-65" className="ink-primary font-semibold">Workshop Production Lead Time (Weeks)</label>
                    <input
                  aria-label="revisionForm.estimatedLeadWeeks"
                  name="tav_revisionform_estimatedleadwe_65"
                  id="tav-revisionform-estimatedleadwe-65"
                      type="number"
                      min="1"
                      max="30"
                      required
                      value={revisionForm.estimatedLeadWeeks}
                      onChange={(e) => setRevisionForm({ ...revisionForm, estimatedLeadWeeks: Math.max(1, Number(e.target.value)) })}
                      className="input-theme w-full rounded-xl border p-2.5"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label htmlFor="tav-revisionform-notes-66" className="ink-primary font-semibold">Scope Modifications &amp; Revision Notes</label>
                  <textarea
                  aria-label="revisionForm.notes"
                  name="tav_revisionform_notes_66"
                  id="tav-revisionform-notes-66"
                    rows={3}
                    value={revisionForm.notes}
                    onChange={(e) => setRevisionForm({ ...revisionForm, notes: e.target.value })}
                    className="input-theme w-full rounded-xl border p-2.5 font-mono text-[11px]"
                  />
                </div>

                {/* Computed Ledger Breakdown */}
                <div className="p-4 rounded-xl surface-inset border border-theme space-y-1.5">
                  <div className="flex justify-between ink-secondary">
                    <span>Items Subtotal:</span>
                    <span className="font-semibold ink-primary">{formatPrice(itemsSubtotal)}</span>
                  </div>
                  <div className="flex justify-between ink-secondary">
                    <span>Insured Crating &amp; Transport:</span>
                    <span className="font-semibold ink-primary">{delivery === 0 ? "Complimentary" : formatPrice(delivery)}</span>
                  </div>
                  <div className="flex justify-between ink-primary font-bold pt-1.5 border-t border-theme">
                    <span>Revised Quoted Commitment:</span>
                    <span className="ink-accent">{formatPrice(totalQuoted)}</span>
                  </div>
                  <div className="flex justify-between ink-accent font-semibold pt-1">
                    <span>25% Advance Required:</span>
                    <span>{formatPrice(advanceRequired)}</span>
                  </div>
                  <div className="flex justify-between ink-secondary">
                    <span>75% Final Balance:</span>
                    <span>{formatPrice(balanceDue)}</span>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-3 pt-3 border-t border-theme">
                  <button
                    type="button"
                    onClick={() => {
                      setIsRevisionModalOpen(false);
                      setRevisionQuote(null);
                    }}
                    className="px-4 py-2 rounded-xl border border-theme text-xs ink-secondary hover:opacity-90"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmittingRevision || totalQuoted <= 0}
                    className="btn-raised btn-raised-primary px-5 py-2 rounded-xl font-semibold text-xs transition-colors disabled:opacity-50"
                  >
                    {isSubmittingRevision ? "Issuing Revision..." : `Issue Revision V${nextVer} (${formatPrice(totalQuoted)})`}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* MODAL 6: Markdown Product Importer */}
      {isImportModalOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-[#040B1A]/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-2xl rounded-2xl surface-card border border-theme p-6 space-y-5 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-theme pb-3">
              <div>
                <span className="text-[10px] uppercase font-bold ink-accent tracking-wider block">
                  Markdown Publishing Pipeline (WEB-007 / WEB-008)
                </span>
                <h3 className="font-semibold text-base ink-primary">Import & Review Product Specifications</h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsImportModalOpen(false);
                  setImportFeedback(null);
                }}
                className="text-xs ink-secondary hover:opacity-90"
              >
                ✕ Close
              </button>
            </div>

            {/* Option 1: Synchronize all product folders from docs/products/* */}
            <div className="p-4 rounded-xl surface-sub border border-theme flex flex-wrap items-center justify-between gap-4">
              <div>
                <strong className="ink-primary text-xs block">Sync Authoritative Product Folders</strong>
                <p className="text-[11px] ink-secondary">
                  Automatically parse and upsert all product folder packages from <code className="font-mono ink-accent">docs/products/*</code> and sync their <code className="font-mono ink-accent">images/</code>.
                </p>
              </div>
              <button
                type="button"
                onClick={handleSyncMarkdownDocs}
                disabled={isImporting}
                className="btn-raised btn-raised-primary px-4 py-2 rounded-xl font-semibold text-xs transition-colors disabled:opacity-50"
              >
                {isImporting ? "Syncing Folders..." : "Sync docs/products/*"}
              </button>
            </div>

            {/* Option 2: Upload single .md specification */}
            <div className="p-4 rounded-xl surface-sub border border-theme space-y-3">
              <div>
                <strong className="ink-primary text-xs block">Upload Single Markdown File (.md)</strong>
                <p className="text-[11px] ink-secondary">
                  Import an individual product markdown specification containing YAML frontmatter headers.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <input
                  aria-label="Upload single product markdown specification file"
                  name="tav_input_file_67"
                  id="tav-input-file-67"
                  type="file"
                  accept=".md"
                  onChange={(e) => setSelectedMdFile(e.target.files?.[0] || null)}
                  className="text-xs ink-secondary file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:surface-sub file:ink-primary hover:file:surface-sub cursor-pointer"
                />
                <button
                  type="button"
                  onClick={handleUploadSingleMdFile}
                  disabled={isImporting || !selectedMdFile}
                  className="btn-raised btn-raised-primary px-4 py-2 rounded-xl border font-semibold text-xs transition-colors disabled:opacity-50"
                >
                  {isImporting ? "Importing File..." : "Import .md"}
                </button>
              </div>
            </div>

            {/* Option 3: Custom Paste / Upload Option */}
            <div className="space-y-2">
              <label htmlFor="tav-10-sku-tav-ed-001-10-slug-ki-68" className="text-xs font-semibold ink-primary block">
                Or Paste Custom Product Markdown (YAML Frontmatter + Body)
              </label>
              <textarea
                  aria-label="---&#10;sku: TAV-ED-001&#10;slug: kinetic-brass-object&#10;title: Kinetic Brass Object&#10;category: art-collectibles&#10;subcategory: Sculptures & Art Objects&#10;primaryMode: READY_STOCK&#10;taxInclusivePrice: 18500&#10;variants:&#10;  - sku: TAV-ED-001-A&#10;    title: Brushed Brass&#10;    taxInclusivePrice: 18500&#10;    initialStock: 5&#10;---&#10;&#10;# Title&#10;Description..."
                  name="tav_10_sku_tav_ed_001_10_slug_ki_68"
                  id="tav-10-sku-tav-ed-001-10-slug-ki-68"
                rows={8}
                placeholder="---&#10;sku: TAV-ED-001&#10;slug: kinetic-brass-object&#10;title: Kinetic Brass Object&#10;category: art-collectibles&#10;subcategory: Sculptures & Art Objects&#10;primaryMode: READY_STOCK&#10;taxInclusivePrice: 18500&#10;variants:&#10;  - sku: TAV-ED-001-A&#10;    title: Brushed Brass&#10;    taxInclusivePrice: 18500&#10;    initialStock: 5&#10;---&#10;&#10;# Title&#10;Description..."
                value={markdownInput}
                onChange={(e) => setMarkdownInput(e.target.value)}
                className="input-theme w-full rounded-xl border p-3 text-xs font-mono"
              />
            </div>

            {/* Feedback Message */}
            {importFeedback && (
              <div
                className={`p-3 rounded-xl text-xs ${
                  importFeedback.startsWith("Error")
                    ? "badge-danger"
                    : "badge-success"
                }`}
              >
                {importFeedback}
              </div>
            )}

            <div className="flex items-center justify-between pt-3 border-t border-theme">
              <span className="text-[11px] ink-secondary">
                Preserves two-component pricing and non-executable documentation integrity.
              </span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setIsImportModalOpen(false);
                    setImportFeedback(null);
                  }}
                  className="px-4 py-2 rounded-xl border border-theme text-xs ink-secondary hover:opacity-90"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={handleImportSingleMarkdown}
                  disabled={isImporting || !markdownInput.trim()}
                  className="btn-raised btn-raised-primary px-5 py-2 rounded-xl font-semibold text-xs transition-colors disabled:opacity-50"
                >
                  {isImporting ? "Importing..." : "Import Specification"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: COMPOSE CLIENT MESSAGE / NEW SUPPORT TICKET */}
      {isComposeTicketModalOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-[#040B1A]/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg rounded-2xl surface-card border border-theme p-6 space-y-5 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-theme pb-4">
              <div>
                <span className="text-[10px] uppercase font-bold tracking-wider ink-accent block">
                  Studio Concierge Outbound Messaging
                </span>
                <h3 className="font-semibold ink-primary text-base">
                  Compose Client Message / New Ticket
                </h3>
                <p className="text-xs ink-secondary">
                  Creates an official studio ticket and dispatches transactional email to the client.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsComposeTicketModalOpen(false)}
                className="ink-secondary hover:opacity-90 text-lg p-1"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleCreateStaffTicket} className="space-y-4 text-xs">
              {/* Client Auto-fill Dropdown or Manual */}
              <div>
                <label htmlFor="tav-select-69" className="text-[11px] font-semibold ink-secondary block mb-1">
                  Select Registered Patron (or enter manually below)
                </label>
                <select
                  name="tav_select_69"
                  id="tav-select-69"
                  onChange={(e) => {
                    const cust = customers.find((c) => c.email === e.target.value);
                    if (cust) {
                      setComposeTicketForm((prev) => ({
                        ...prev,
                        name: cust.name,
                        email: cust.email,
                        phone: cust.phone || "",
                      }));
                    }
                  }}
                  className="input-theme w-full rounded-xl border px-3 py-2 text-xs"
                >
                  <option value="">-- Choose from registered client directory --</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.email}>
                      {c.name} ({c.email}) {c.practiceOrStudio ? `· ${c.practiceOrStudio}` : ""}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="tav-ar-vikramaditya-sharma-70" className="text-[11px] font-semibold ink-secondary block mb-1">
                    Client Legal Name *
                  </label>
                  <input
                  aria-label="Ar. Vikramaditya Sharma"
                  name="tav_ar_vikramaditya_sharma_70"
                  id="tav-ar-vikramaditya-sharma-70"
                    type="text"
                    required
                    placeholder="Ar. Vikramaditya Sharma"
                    value={composeTicketForm.name}
                    onChange={(e) => setComposeTicketForm({ ...composeTicketForm, name: e.target.value })}
                    className="input-theme w-full rounded-xl border px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="tav-patron-studio-in-71" className="text-[11px] font-semibold ink-secondary block mb-1">
                    Client Email (Receives Message) *
                  </label>
                  <input
                  aria-label="patron@studio.in"
                  name="tav_patron_studio_in_71"
                  id="tav-patron-studio-in-71"
                    type="email"
                    required
                    placeholder="patron@studio.in"
                    value={composeTicketForm.email}
                    onChange={(e) => setComposeTicketForm({ ...composeTicketForm, email: e.target.value })}
                    className="input-theme w-full rounded-xl border px-3 py-2 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="tav-9876543210-72" className="text-[11px] font-semibold ink-secondary block mb-1">
                    Phone (10-Digit Mobile)
                  </label>
                  <input
                  aria-label="9876543210"
                  name="tav_9876543210_72"
                  id="tav-9876543210-72"
                    type="text"
                    placeholder="9876543210"
                    value={composeTicketForm.phone}
                    onChange={(e) => setComposeTicketForm({ ...composeTicketForm, phone: e.target.value })}
                    className="input-theme w-full rounded-xl border px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="tav-composeticketform-ordernumbe-73" className="text-[11px] font-semibold ink-secondary block mb-1">
                    Linked Consignment (Optional)
                  </label>
                  <select
                  aria-label="composeTicketForm.orderNumber"
                  name="tav_composeticketform_ordernumbe_73"
                  id="tav-composeticketform-ordernumbe-73"
                    value={composeTicketForm.orderNumber}
                    onChange={(e) => setComposeTicketForm({ ...composeTicketForm, orderNumber: e.target.value })}
                    className="input-theme w-full rounded-xl border px-3 py-2 text-xs font-mono"
                  >
                    <option value="">-- No linked order --</option>
                    {orders.map((o) => (
                      <option key={o.id} value={o.orderNumber}>
                        {o.orderNumber} ({o.customerName})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="tav-composeticketform-category-74" className="text-[11px] font-semibold ink-secondary block mb-1">
                    Category *
                  </label>
                  <select
                  aria-label="composeTicketForm.category"
                  name="tav_composeticketform_category_74"
                  id="tav-composeticketform-category-74"
                    value={composeTicketForm.category}
                    onChange={(e) => setComposeTicketForm({ ...composeTicketForm, category: e.target.value as any })}
                    className="input-theme w-full rounded-xl border px-3 py-2 text-xs"
                  >
                    <option value="ORDER_INQUIRY">Order Inquiry</option>
                    <option value="SPEC_ALTERATION">Spec Alteration (7-Day Grace)</option>
                    <option value="DELIVERY_SCHEDULE">Delivery Schedule</option>
                    <option value="DAMAGE_REPORT">Damage Report</option>
                    <option value="CANCELLATION">Cancellation &amp; Refund</option>
                    <option value="GENERAL_ASSISTANCE">General Assistance</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="tav-composeticketform-priority-75" className="text-[11px] font-semibold ink-secondary block mb-1">
                    Priority *
                  </label>
                  <select
                  aria-label="composeTicketForm.priority"
                  name="tav_composeticketform_priority_75"
                  id="tav-composeticketform-priority-75"
                    value={composeTicketForm.priority}
                    onChange={(e) => setComposeTicketForm({ ...composeTicketForm, priority: e.target.value as any })}
                    className="input-theme w-full rounded-xl border px-3 py-2 text-xs"
                  >
                    <option value="NORMAL">Normal Priority</option>
                    <option value="HIGH">High Priority</option>
                    <option value="URGENT">Urgent Priority</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="tav-e-g-bespoke-walnut-console-a-76" className="text-[11px] font-semibold ink-secondary block mb-1">
                  Subject *
                </label>
                <input
                  aria-label="e.g. Bespoke Walnut Console Alteration / Crating Update"
                  name="tav_e_g_bespoke_walnut_console_a_76"
                  id="tav-e-g-bespoke-walnut-console-a-76"
                  type="text"
                  required
                  placeholder="e.g. Bespoke Walnut Console Alteration / Crating Update"
                  value={composeTicketForm.subject}
                  onChange={(e) => setComposeTicketForm({ ...composeTicketForm, subject: e.target.value })}
                  className="input-theme w-full rounded-xl border px-3 py-2 text-xs"
                />
              </div>

              <div>
                <label htmlFor="tav-dear-patron-we-are-reaching--77" className="text-[11px] font-semibold ink-secondary block mb-1">
                  Initial Message to Client *
                </label>
                <textarea
                  aria-label="Dear Patron, we are reaching out regarding..."
                  name="tav_dear_patron_we_are_reaching__77"
                  id="tav-dear-patron-we-are-reaching--77"
                  rows={4}
                  required
                  placeholder="Dear Patron, we are reaching out regarding..."
                  value={composeTicketForm.initialMessage}
                  onChange={(e) => setComposeTicketForm({ ...composeTicketForm, initialMessage: e.target.value })}
                  className="input-theme w-full rounded-xl border p-3 text-xs font-mono leading-relaxed"
                />
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-theme">
                <span className="text-[11px] ink-muted">
                  Staff author: {currentStaff.name}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsComposeTicketModalOpen(false)}
                    className="px-4 py-2 rounded-xl surface-sub text-xs font-semibold ink-secondary hover:opacity-90"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isCreatingTicket}
                    className="btn-raised btn-raised-primary px-5 py-2 rounded-xl text-xs font-semibold transition-colors disabled:opacity-50"
                  >
                    {isCreatingTicket ? "Dispatching..." : "Dispatch Email & Open Ticket"}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* MODAL: ADJUST PHYSICAL INVENTORY STOCK */}
      {adjustStockModalItem && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-[#040B1A]/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-xl rounded-2xl surface-card border border-theme p-6 space-y-5 shadow-2xl ink-primary max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-theme pb-4 shrink-0">
              <div>
                <span className="text-[10px] uppercase font-bold ink-accent tracking-wider block">
                  Studio Stock Ledger Adjustment
                </span>
                <h3 className="font-semibold ink-primary text-base">
                  Adjust SKU: {adjustStockModalItem.sku}
                </h3>
                <p className="text-xs ink-secondary">
                  {adjustStockModalItem.productName} ({adjustStockModalItem.finishName})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAdjustStockModalItem(null)}
                className="ink-secondary hover:ink-secondary text-lg p-1"
              >
                ✕
              </button>
            </div>

            {/* Quick KPI Bar */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 p-3 rounded-xl surface-inset border border-theme text-center text-xs shrink-0">
              <div>
                <span className="text-[10px] ink-secondary block">Physical On-Hand</span>
                <strong className="ink-primary font-mono text-base">{adjustStockModalItem.onHandStock}</strong>
              </div>
              <div>
                <span className="text-[10px] ink-secondary block">Committed</span>
                <strong className="ink-warning font-mono text-base">{adjustStockModalItem.reservedStock}</strong>
              </div>
              <div>
                <span className="text-[10px] ink-secondary block">Available (ATS)</span>
                <strong className="ink-success font-mono text-base">{adjustStockModalItem.availableStock}</strong>
              </div>
              <div>
                <span className="text-[10px] ink-secondary block">Location Bay</span>
                <strong className="ink-accent font-mono text-xs block mt-0.5 truncate" title={adjustStockModalItem.warehouseLocation || "Unassigned"}>
                  {adjustStockModalItem.warehouseLocation || "Unassigned"}
                </strong>
              </div>
            </div>

            {(adjustStockModalItem.isDraft || !adjustStockModalItem.isPublished || !adjustStockModalItem.productIsPublished) && (
              <div className="p-3.5 rounded-xl badge-warning text-xs flex items-start gap-3 shrink-0">
                <span className="text-base leading-none mt-0.5">⚠️</span>
                <div>
                  <strong className="block font-semibold ink-warning">Catalogue Draft Notice · Refills Discouraged</strong>
                  <span className="text-[11px] ink-warning/90 leading-relaxed">
                    This edition belongs to an unpublished draft catalogue work. It is not currently active or purchasable by clients on the storefront. Avoid restocking finished units until this catalogue piece is formally approved and published.
                  </span>
                </div>
              </div>
            )}

            {/* Mode Switcher Tabs */}
            <div className="flex items-center gap-1 p-1 rounded-xl surface-sub border border-theme shrink-0">
              <button
                type="button"
                onClick={() => setAdjustModalTab("QUANTITY")}
                className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold transition-all flex items-center justify-center gap-1.5 ${
                  adjustModalTab === "QUANTITY"
                    ? "badge-warm  ink-primary  shadow-xs"
                    : "ink-secondary hover:opacity-90 "
                }`}
              >
                <span>📦</span>
                <span>Physical Stock</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setAdjustModalTab("LOCATION");
                  setLocationBayInput(adjustStockModalItem.warehouseLocation || "");
                }}
                className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold transition-all flex items-center justify-center gap-1.5 ${
                  adjustModalTab === "LOCATION"
                    ? "badge-warm  ink-primary  shadow-xs"
                    : "ink-secondary hover:opacity-90 "
                }`}
              >
                <span>🏷️</span>
                <span>Location Bay</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setAdjustModalTab("THRESHOLDS");
                  setThresholdMinInput(adjustStockModalItem.lowStockThreshold ?? 2);
                  setThresholdMaxInput(adjustStockModalItem.maxStockThreshold ?? 50);
                }}
                className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold transition-all flex items-center justify-center gap-1.5 ${
                  adjustModalTab === "THRESHOLDS"
                    ? "badge-warm  ink-primary  shadow-xs"
                    : "ink-secondary hover:opacity-90 "
                }`}
              >
                <span>⚙️</span>
                <span>Min/Max Guard</span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto pr-1">
              {/* TAB 1: PHYSICAL QUANTITY ADJUSTMENT */}
              {adjustModalTab === "QUANTITY" && (
                <form onSubmit={handleAdjustStock} className="space-y-4 text-xs">
                  <div>
                    <label htmlFor="tav-adjuststockform-type-78" className="text-[11px] font-semibold ink-secondary block mb-1">
                      Adjustment Movement Type *
                    </label>
                    <select
                  aria-label="adjustStockForm.type"
                  name="tav_adjuststockform_type_78"
                  id="tav-adjuststockform-type-78"
                      value={adjustStockForm.type}
                      onChange={(e) => setAdjustStockForm({ ...adjustStockForm, type: e.target.value as any })}
                      className="input-theme w-full rounded-xl border px-3 py-2"
                    >
                      <option value="RESTOCK">Studio Restock (+ Inbound)</option>
                      <option value="FOUNDRY_RECEIPT">Foundry Batch Lot Receipt (+ Inbound)</option>
                      <option value="RETURN_RESTOCK">Client Return Restocked (+ Inbound)</option>
                      <option value="MANUAL_ADJUSTMENT">Manual Cycle Count Audit (+/- Variance)</option>
                      <option value="SCRAP_DISCREPANCY">Defect / Foundry Melt Reclaim (- Outbound Scrap)</option>
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="tav-adjuststockform-quantitydelt-79" className="text-[11px] font-semibold ink-secondary block mb-1">
                        Quantity Delta (+ / -) *
                      </label>
                      <input
                  aria-label="adjustStockForm.quantityDelta"
                  name="tav_adjuststockform_quantitydelt_79"
                  id="tav-adjuststockform-quantitydelt-79"
                        type="number"
                        required
                        value={adjustStockForm.quantityDelta}
                        onChange={(e) => setAdjustStockForm({ ...adjustStockForm, quantityDelta: parseInt(e.target.value, 10) || 0 })}
                        className="input-theme w-full rounded-xl border px-3 py-2 font-mono"
                      />
                      <span className="text-[10px] ink-secondary mt-1 block">
                        Resulting on-hand:{" "}
                        <strong className="ink-primary">
                          {Math.max(
                            0,
                            adjustStockModalItem.onHandStock +
                              (adjustStockForm.type === "SCRAP_DISCREPANCY"
                                ? -Math.abs(adjustStockForm.quantityDelta)
                                : adjustStockForm.quantityDelta)
                          )}
                        </strong>
                      </span>
                    </div>

                    <div>
                      <label htmlFor="tav-e-g-po-2026-088-lot-4-80" className="text-[11px] font-semibold ink-secondary block mb-1">
                        Reference Document # *
                      </label>
                      <input
                  aria-label="e.g. PO-2026-088 / LOT-4"
                  name="tav_e_g_po_2026_088_lot_4_80"
                  id="tav-e-g-po-2026-088-lot-4-80"
                        type="text"
                        required
                        placeholder="e.g. PO-2026-088 / LOT-4"
                        value={adjustStockForm.referenceId}
                        onChange={(e) => setAdjustStockForm({ ...adjustStockForm, referenceId: e.target.value })}
                        className="input-theme w-full rounded-xl border px-3 py-2 font-mono"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="tav-document-rationale-for-physi-81" className="text-[11px] font-semibold ink-secondary block mb-1">
                      Reason &amp; Audit Notes
                    </label>
                    <textarea
                  aria-label="Document rationale for physical count adjustment..."
                  name="tav_document_rationale_for_physi_81"
                  id="tav-document-rationale-for-physi-81"
                      rows={2}
                      placeholder="Document rationale for physical count adjustment..."
                      value={adjustStockForm.notes}
                      onChange={(e) => setAdjustStockForm({ ...adjustStockForm, notes: e.target.value })}
                      className="input-theme w-full rounded-xl border p-3"
                    />
                  </div>

                  <div className="flex items-center justify-between pt-3 border-t border-theme">
                    <span className="text-[11px] ink-secondary">
                      Authorizing: {currentStaff.name} ({currentStaff.role})
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setAdjustStockModalItem(null)}
                        className="px-4 py-2 rounded-xl btn-raised btn-raised-neutral border text-xs font-semibold"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="btn-raised btn-raised-primary px-5 py-2 rounded-xl text-xs font-semibold"
                      >
                        Commit Adjustment
                      </button>
                    </div>
                  </div>
                </form>
              )}

              {/* TAB 2: LOCATION BAY MANAGEMENT */}
              {adjustModalTab === "LOCATION" && (
                <form onSubmit={handleSaveLocationBay} className="space-y-4 text-xs">
                  <div>
                    <label htmlFor="tav-e-g-delhi-studio-hub-bay-a1--82" className="text-[11px] font-semibold ink-secondary block mb-1">
                      Warehouse Location Bay / Shelf Code *
                    </label>
                    <input
                  aria-label="e.g. Delhi Studio Hub — Bay A1 (Clocks)"
                  name="tav_e_g_delhi_studio_hub_bay_a1__82"
                  id="tav-e-g-delhi-studio-hub-bay-a1--82"
                      type="text"
                      required
                      placeholder="e.g. Delhi Studio Hub — Bay A1 (Clocks)"
                      value={locationBayInput}
                      onChange={(e) => setLocationBayInput(e.target.value)}
                      className="input-theme w-full rounded-xl border px-3.5 py-2.5 font-mono"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-[11px] font-semibold ink-secondary block">
                        Or select a studio hub preset ({locationBayPresets.length} available):
                      </span>
                      <button
                        type="button"
                        onClick={() => setIsManageBaysModalOpen(true)}
                        className="text-[11px] ink-accent hover:underline font-semibold"
                      >
                        Manage Presets ⚙
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-40 overflow-y-auto pr-1">
                      {locationBayPresets.map((preset) => (
                        <div
                          key={preset}
                          className={`flex items-center justify-between rounded-lg border text-[11px] transition-colors p-1.5 ${
                            locationBayInput === preset
                              ? "badge-warning  font-semibold"
                              : "surface-inset border-theme ink-secondary hover:border-theme-strong "
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => setLocationBayInput(preset)}
                            className="text-left truncate flex-1 hover:opacity-90 px-1"
                            title={preset}
                          >
                            {preset}
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRemoveLocationPreset(preset);
                            }}
                            className="ink-secondary hover:ink-danger px-1 text-xs"
                            title={`Remove '${preset}' from presets`}
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>

                    {/* Inline Add Preset */}
                    <div className="pt-2 flex items-center gap-2">
                      <input
                  aria-label="Add new preset (e.g. Delhi Studio Hub — Bay B3)..."
                  name="tav_add_new_preset_e_g_delhi_stu_83"
                  id="tav-add-new-preset-e-g-delhi-stu-83"
                        type="text"
                        placeholder="Add new preset (e.g. Delhi Studio Hub — Bay B3)..."
                        value={newBayNameInput}
                        onChange={(e) => setNewBayNameInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleAddLocationPreset(newBayNameInput);
                            setNewBayNameInput("");
                          }
                        }}
                        className="input-theme flex-1 rounded-xl border px-3 py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          handleAddLocationPreset(newBayNameInput);
                          setNewBayNameInput("");
                        }}
                        className="px-3 py-1.5 rounded-xl btn-raised btn-raised-neutral border text-xs font-semibold whitespace-nowrap"
                      >
                        + Add Preset
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-3 border-t border-theme">
                    <div>
                      {adjustStockModalItem.warehouseLocation && adjustStockModalItem.warehouseLocation.trim() !== "" && (
                        <button
                          type="button"
                          onClick={handleClearLocationBay}
                          className="btn-raised btn-raised-danger px-3 py-1.5 text-xs font-semibold"
                          title="Unassign and remove location bay from this SKU"
                        >
                          Clear Bay (Unassign)
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setAdjustStockModalItem(null)}
                        className="px-4 py-2 rounded-xl btn-raised btn-raised-neutral border text-xs font-semibold"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="btn-raised btn-raised-primary px-5 py-2 rounded-xl text-xs font-semibold"
                      >
                        Save Location Bay
                      </button>
                    </div>
                  </div>
                </form>
              )}

              {/* TAB 3: MIN / MAX THRESHOLDS GUARD */}
              {adjustModalTab === "THRESHOLDS" && (
                <form onSubmit={handleSaveThresholds} className="space-y-4 text-xs">
                  <div className="grid grid-cols-2 gap-4">
                    <div className="p-3.5 rounded-xl surface-inset border border-theme space-y-2">
                      <label htmlFor="tav-thresholdmininput-84" className="text-[11px] font-semibold ink-warning block">
                        Min Stock Threshold (Reorder Alert) *
                      </label>
                      <input
                  aria-label="thresholdMinInput"
                  name="tav_thresholdmininput_84"
                  id="tav-thresholdmininput-84"
                        type="number"
                        min={0}
                        required
                        value={thresholdMinInput}
                        onChange={(e) => setThresholdMinInput(Math.max(0, parseInt(e.target.value, 10) || 0))}
                        className="input-theme w-full rounded-xl border px-3.5 py-2 font-mono text-base"
                      />
                      <p className="text-[10px] ink-secondary leading-relaxed">
                        When available stock drops to or below this number, the SKU will display a "LOW STOCK" badge on this console.
                      </p>
                    </div>

                    <div className="p-3.5 rounded-xl surface-inset border border-theme space-y-2">
                      <label htmlFor="tav-thresholdmaxinput-85" className="text-[11px] font-semibold ink-accent block">
                        Max Stock Threshold (Ceiling Capacity) *
                      </label>
                      <input
                  aria-label="thresholdMaxInput"
                  name="tav_thresholdmaxinput_85"
                  id="tav-thresholdmaxinput-85"
                        type="number"
                        min={1}
                        required
                        value={thresholdMaxInput}
                        onChange={(e) => setThresholdMaxInput(Math.max(1, parseInt(e.target.value, 10) || 1))}
                        className="input-theme w-full rounded-xl border px-3.5 py-2 font-mono text-base"
                      />
                      <p className="text-[10px] ink-secondary leading-relaxed">
                        Physical bay ceiling capacity. Prevents over-purchasing or overflowing dedicated studio storage racks.
                      </p>
                    </div>
                  </div>

                  <div className="p-3 rounded-xl surface-inset border border-theme text-[11px] ink-secondary flex items-center justify-between">
                    <span>Safe operational stock window:</span>
                    <span className="font-mono ink-primary font-semibold">
                      {thresholdMinInput} to {thresholdMaxInput} units
                    </span>
                  </div>

                  <div className="flex items-center justify-between pt-3 border-t border-theme">
                    <span className="text-[11px] ink-secondary">
                      Authorizing: {currentStaff.name}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setAdjustStockModalItem(null)}
                        className="px-4 py-2 rounded-xl btn-raised btn-raised-neutral border text-xs font-semibold"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="btn-raised btn-raised-primary px-5 py-2 rounded-xl text-xs font-semibold"
                      >
                        Save Guardrails
                      </button>
                    </div>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL: CHRONOLOGICAL STOCK MOVEMENTS LEDGER */}
      {viewMovementsItem && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-[#040B1A]/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-4xl rounded-2xl surface-card border border-theme p-6 space-y-5 shadow-2xl max-h-[85vh] flex flex-col ink-primary">
            <div className="flex items-center justify-between border-b border-theme pb-4 shrink-0">
              <div>
                <span className="text-[10px] uppercase font-bold ink-accent tracking-wider block">
                  Stock Movement Audit Trail
                </span>
                <h3 className="font-semibold ink-primary text-base">
                  Chronological Ledger: {viewMovementsItem.sku}
                </h3>
                <p className="text-xs ink-secondary">
                  {viewMovementsItem.productName} · Current Available: <strong className="ink-success font-mono">{viewMovementsItem.availableStock}</strong> units
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => exportAuditTrailCsv(viewMovementsItem)}
                  className="btn-raised btn-raised-emerald px-3 py-1.5 text-xs font-semibold flex items-center gap-1.5"
                  title="Download chronological audit ledger for this SKU as CSV"
                >
                  <span>⬇</span>
                  <span>Download CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMovementsItem(null)}
                  className="ink-secondary hover:ink-secondary text-lg p-1"
                >
                  ✕
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto pr-1">
              {stockMovements.filter((m) => m.inventoryId === viewMovementsItem.id || m.sku === viewMovementsItem.sku).length === 0 ? (
                <div className="text-center py-10 text-xs ink-muted">
                  No movement entries logged for this SKU yet.
                </div>
              ) : (
                <div className="rounded-xl border border-theme overflow-hidden">
                  <table className="table-fixed w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-theme surface-sub text-[10px] font-bold uppercase tracking-wider ink-secondary">
                        <th className="py-2.5 px-3 w-40 min-w-[150px]">Timestamp</th>
                        <th className="py-2.5 px-3 w-44 min-w-[160px]">Type</th>
                        <th className="py-2.5 px-3 w-20 text-center">Delta</th>
                        <th className="py-2.5 px-3 w-20 text-center">Balance</th>
                        <th className="py-2.5 px-3 w-36 min-w-[130px]">Reference</th>
                        <th className="py-2.5 px-3 w-32 min-w-[110px]">Staff</th>
                        <th className="py-2.5 px-3 min-w-[220px]">Audit Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-theme">
                      {stockMovements
                        .filter((m) => m.inventoryId === viewMovementsItem.id || m.sku === viewMovementsItem.sku)
                        .map((m) => (
                          <tr key={m.id} className="surface-row-hover transition-colors">
                            <td className="py-2.5 px-3 font-mono text-[11px] ink-secondary whitespace-nowrap">
                              {m.timestamp}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                                m.type === "FOUNDRY_RECEIPT" || m.type === "RESTOCK" || m.type === "RETURN_RESTOCK"
                                  ? "badge-success"
                                  : m.type === "COMMITTED_RESERVE"
                                  ? "badge-warning"
                                  : "badge-neutral border-theme   "
                              }`}>
                                {m.type}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-center font-mono font-bold">
                              <span className={m.quantity >= 0 ? "ink-success" : "ink-danger"}>
                                {m.quantity > 0 ? `+${m.quantity}` : m.quantity}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-center font-mono font-bold ink-primary">
                              {m.balanceAfter}
                            </td>
                            <td className="py-2.5 px-3 font-mono text-[11px] ink-accent font-bold whitespace-nowrap">
                              {m.referenceId}
                            </td>
                            <td className="py-2.5 px-3 ink-secondary text-[11px] whitespace-nowrap">
                              {m.staffName}
                            </td>
                            <td className="py-2.5 px-3 min-w-[220px]">
                              <div className="text-[11px] font-medium ink-secondary surface-sub px-2.5 py-1.5 rounded-md border border-theme leading-snug break-words">
                                {m.notes}
                              </div>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-theme shrink-0">
              <span className="text-[11px] ink-secondary">
                Immutable ledger powered by Prisma InventoryLedger schema
              </span>
              <button
                type="button"
                onClick={() => setViewMovementsItem(null)}
                className="px-4 py-2 rounded-xl btn-raised btn-raised-neutral text-xs font-semibold border"
              >
                Close Ledger
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: ASSIGN WAREHOUSE LOCATION BAY */}
      {locationBayModalItem && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-[#040B1A]/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg rounded-2xl surface-card border border-theme p-6 space-y-5 shadow-2xl ink-primary max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-theme pb-4">
              <div>
                <span className="text-[10px] uppercase font-bold ink-accent tracking-wider block">
                  Warehouse Logistics &amp; Binning
                </span>
                <h3 className="font-semibold ink-primary text-base">
                  Assign Location Bay: {locationBayModalItem.sku}
                </h3>
                <p className="text-xs ink-secondary">
                  {locationBayModalItem.productName} · {locationBayModalItem.variantTitle}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLocationBayModalItem(null)}
                className="ink-secondary hover:ink-secondary text-lg p-1"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveLocationBay} className="space-y-4 text-xs">
              <div>
                <label htmlFor="tav-e-g-delhi-studio-hub-bay-a1--86" className="text-[11px] font-semibold ink-secondary block mb-1">
                  Warehouse Location Bay / Shelf Code *
                </label>
                <input
                  aria-label="e.g. Delhi Studio Hub — Bay A1 (Clocks)"
                  name="tav_e_g_delhi_studio_hub_bay_a1__86"
                  id="tav-e-g-delhi-studio-hub-bay-a1--86"
                  type="text"
                  required
                  placeholder="e.g. Delhi Studio Hub — Bay A1 (Clocks)"
                  value={locationBayInput}
                  onChange={(e) => setLocationBayInput(e.target.value)}
                  className="input-theme w-full rounded-xl border px-3.5 py-2.5 font-mono"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[11px] font-semibold ink-secondary block">
                    Or select a standard studio hub preset ({locationBayPresets.length} available):
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsManageBaysModalOpen(true)}
                    className="text-[11px] ink-accent hover:underline font-semibold"
                  >
                    Manage Presets ⚙
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto pr-1">
                  {locationBayPresets.map((preset) => (
                    <div
                      key={preset}
                      className={`flex items-center justify-between rounded-lg border text-[11px] transition-colors p-1.5 ${
                        locationBayInput === preset
                          ? "badge-warning  font-semibold"
                          : "surface-inset border-theme ink-secondary hover:border-theme-strong "
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setLocationBayInput(preset)}
                        className="text-left truncate flex-1 hover:opacity-90 px-1"
                        title={preset}
                      >
                        {preset}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRemoveLocationPreset(preset);
                        }}
                        className="ink-secondary hover:ink-danger px-1 text-xs"
                        title={`Remove '${preset}' from presets`}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>

                {/* Inline Add Preset */}
                <div className="pt-2 flex items-center gap-2">
                  <input
                  aria-label="Add new preset (e.g. Delhi Studio Hub — Bay B3)..."
                  name="tav_add_new_preset_e_g_delhi_stu_87"
                  id="tav-add-new-preset-e-g-delhi-stu-87"
                    type="text"
                    placeholder="Add new preset (e.g. Delhi Studio Hub — Bay B3)..."
                    value={newBayNameInput}
                    onChange={(e) => setNewBayNameInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleAddLocationPreset(newBayNameInput);
                        setNewBayNameInput("");
                      }
                    }}
                    className="input-theme flex-1 rounded-xl border px-3 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      handleAddLocationPreset(newBayNameInput);
                      setNewBayNameInput("");
                    }}
                    className="px-3 py-1.5 rounded-xl btn-raised btn-raised-neutral border text-xs font-semibold whitespace-nowrap"
                  >
                    + Add Preset
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-theme">
                <div>
                  {locationBayModalItem.warehouseLocation && locationBayModalItem.warehouseLocation.trim() !== "" && (
                    <button
                      type="button"
                      onClick={handleClearLocationBay}
                      className="btn-raised btn-raised-danger px-3 py-1.5 text-xs font-semibold"
                      title="Unassign and remove location bay from this SKU"
                    >
                      Clear Bay (Unassign)
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setLocationBayModalItem(null)}
                    className="px-4 py-2 rounded-xl btn-raised btn-raised-neutral border text-xs font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="btn-raised btn-raised-primary px-5 py-2 rounded-xl text-xs font-semibold"
                  >
                    Save Location Bay
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: MANAGE ALL STUDIO LOCATION BAYS DIRECTORY */}
      {isManageBaysModalOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-[#040B1A]/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-xl rounded-2xl surface-card border border-theme p-6 space-y-5 shadow-2xl ink-primary max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-theme pb-4 shrink-0">
              <div>
                <span className="text-[10px] uppercase font-bold ink-accent tracking-wider block">
                  Warehouse Logistics &amp; Binning
                </span>
                <h3 className="font-semibold ink-primary text-base">
                  Studio Location Bay Directory ({locationBayPresets.length} Bays)
                </h3>
                <p className="text-xs ink-secondary">
                  Add or remove standardized warehouse bins, shelves, and storage zones across all SKUs.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsManageBaysModalOpen(false)}
                className="ink-secondary hover:ink-secondary text-lg p-1"
              >
                ✕
              </button>
            </div>

            {/* Add New Bay */}
            <div className="p-3.5 rounded-xl surface-inset border border-theme space-y-2 shrink-0">
              <label htmlFor="tav-e-g-delhi-studio-hub-mezzani-88" className="text-[11px] font-semibold ink-secondary block">
                Add New Studio Location Bay / Bin Preset
              </label>
              <div className="flex items-center gap-2">
                <input
                  aria-label="e.g. Delhi Studio Hub — Mezzanine Rack M3"
                  name="tav_e_g_delhi_studio_hub_mezzani_88"
                  id="tav-e-g-delhi-studio-hub-mezzani-88"
                  type="text"
                  placeholder="e.g. Delhi Studio Hub — Mezzanine Rack M3"
                  value={newBayNameInput}
                  onChange={(e) => setNewBayNameInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddLocationPreset(newBayNameInput);
                      setNewBayNameInput("");
                    }
                  }}
                  className="input-theme flex-1 rounded-xl border px-3.5 py-2 text-xs"
                />
                <button
                  type="button"
                  onClick={() => {
                    handleAddLocationPreset(newBayNameInput);
                    setNewBayNameInput("");
                  }}
                  className="px-4 py-2 rounded-xl badge-warm ink-primary text-xs font-semibold shadow-xs"
                >
                  + Add Bay
                </button>
              </div>
            </div>

            {pendingBayDelete && (
              <div className="p-3 rounded-xl badge-danger flex items-center justify-between gap-3 text-xs shrink-0">
                <span>
                  SKUs are assigned to <strong className="font-mono">{pendingBayDelete}</strong>. Confirm removing preset?
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button type="button" onClick={() => setPendingBayDelete(null)} className="btn-raised btn-raised-neutral px-2.5 py-1 text-xs">
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const b = pendingBayDelete;
                      setPendingBayDelete(null);
                      void handleRemoveLocationPreset(b);
                    }}
                    className="btn-raised btn-raised-danger px-2.5 py-1 text-xs"
                  >
                    Remove Preset
                  </button>
                </div>
              </div>
            )}

            {/* List of Bays with SKU counts */}
            <div className="flex-1 overflow-y-auto pr-1 space-y-2">
              {locationBayPresets.map((bay) => {
                const assignedSkus = inventory.filter((i) => i.warehouseLocation === bay);
                return (
                  <div
                    key={bay}
                    className="flex items-center justify-between p-3 rounded-xl border border-theme surface-card hover:border-theme-strong transition-all"
                  >
                    <div>
                      <div className="font-mono text-xs ink-primary font-medium">
                        {bay}
                      </div>
                      <div className="text-[11px] ink-secondary mt-0.5">
                        {assignedSkus.length > 0 ? (
                          <span className="ink-accent font-semibold">
                            {assignedSkus.length} SKU{assignedSkus.length > 1 ? "s" : ""} assigned ({assignedSkus.map(s => s.sku).join(", ")})
                          </span>
                        ) : (
                          <span className="ink-muted">0 SKUs assigned (Available)</span>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (assignedSkus.length > 0) {
                          setPendingBayDelete(bay);
                          return;
                        }
                        void handleRemoveLocationPreset(bay);
                      }}
                      className="px-2.5 py-1 text-xs rounded-lg ink-danger hover:bg-rose-500/10 border-transparent hover:border-theme-strong transition-colors"
                      title={`Delete preset '${bay}'`}
                    >
                      Delete
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-theme shrink-0">
              <span className="text-[11px] ink-secondary">
                Studio storage binning directory
              </span>
              <button
                type="button"
                onClick={() => setIsManageBaysModalOpen(false)}
                className="px-4 py-2 rounded-xl btn-raised btn-raised-neutral text-xs font-semibold border"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: CONFIGURE MIN / MAX THRESHOLDS */}
      {thresholdModalItem && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-[#040B1A]/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg rounded-2xl surface-card border border-theme p-6 space-y-5 shadow-2xl ink-primary max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-theme pb-4">
              <div>
                <span className="text-[10px] uppercase font-bold ink-accent tracking-wider block">
                  Inventory Guardrails &amp; Replenishment Rules
                </span>
                <h3 className="font-semibold ink-primary text-base">
                  Order Thresholds: {thresholdModalItem.sku}
                </h3>
                <p className="text-xs ink-secondary">
                  {thresholdModalItem.productName} · Current Available: <strong className="ink-success font-mono">{thresholdModalItem.availableStock}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setThresholdModalItem(null)}
                className="ink-secondary hover:ink-secondary text-lg p-1"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveThresholds} className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-4">
                <div className="p-3.5 rounded-xl surface-inset border border-theme space-y-2">
                  <label htmlFor="tav-thresholdmininput-89" className="text-[11px] font-semibold ink-warning block">
                    Min Stock Threshold (Reorder Alert) *
                  </label>
                  <input
                  aria-label="thresholdMinInput"
                  name="tav_thresholdmininput_89"
                  id="tav-thresholdmininput-89"
                    type="number"
                    min={0}
                    required
                    value={thresholdMinInput}
                    onChange={(e) => setThresholdMinInput(Math.max(0, parseInt(e.target.value, 10) || 0))}
                    className="input-theme w-full rounded-xl border px-3.5 py-2 font-mono text-base"
                  />
                  <p className="text-[10px] ink-secondary leading-relaxed">
                    When available stock drops to or below this number, the SKU will display a "LOW STOCK" badge on this console.
                  </p>
                </div>

                <div className="p-3.5 rounded-xl surface-inset border border-theme space-y-2">
                  <label htmlFor="tav-thresholdmaxinput-90" className="text-[11px] font-semibold ink-accent block">
                    Max Stock Threshold (Ceiling Capacity) *
                  </label>
                  <input
                  aria-label="thresholdMaxInput"
                  name="tav_thresholdmaxinput_90"
                  id="tav-thresholdmaxinput-90"
                    type="number"
                    min={1}
                    required
                    value={thresholdMaxInput}
                    onChange={(e) => setThresholdMaxInput(Math.max(1, parseInt(e.target.value, 10) || 1))}
                    className="input-theme w-full rounded-xl border px-3.5 py-2 font-mono text-base"
                  />
                  <p className="text-[10px] ink-secondary leading-relaxed">
                    Physical bay ceiling capacity. Prevents over-purchasing or overflowing dedicated studio storage racks.
                  </p>
                </div>
              </div>

              <div className="p-3 rounded-xl surface-inset border border-theme text-[11px] ink-secondary flex items-center justify-between">
                <span>Safe operational stock window:</span>
                <span className="font-mono ink-primary font-semibold">
                  {thresholdMinInput} to {thresholdMaxInput} units
                </span>
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-theme">
                <span className="text-[11px] ink-secondary">
                  Authorizing: {currentStaff.name}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setThresholdModalItem(null)}
                    className="px-4 py-2 rounded-xl btn-raised btn-raised-neutral border text-xs font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="btn-raised btn-raised-primary px-5 py-2 rounded-xl text-xs font-semibold"
                  >
                    Save Thresholds
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Printable Consignment Packing & Delivery Slip */}
      <DeliverySlipModal
        order={deliverySlipOrder}
        sellerDetails={sellerDetails}
        staffName={currentStaff.name}
        onClose={() => setDeliverySlipOrder(null)}
      />

      {/* Global Floating Toast Feedback (Visible over Modals & All Workspaces) */}
      {actionFeedback && (
        <div
          role="status"
          className={`fixed bottom-5 right-5 z-[110] max-w-md rounded-2xl px-4 py-3 text-xs font-semibold shadow-2xl flex items-center justify-between gap-3 ${
            actionFeedback.type === "error" ? "badge-danger border border-theme-strong" : "badge-success border border-theme-strong"
          }`}
        >
          <span>{actionFeedback.text}</span>
          <button
            type="button"
            onClick={() => setActionFeedback(null)}
            className="btn-raised btn-raised-neutral px-2 py-0.5 text-[10px]"
            aria-label="Dismiss notification"
          >
            ✕
          </button>
        </div>
      )}

      {/* MODAL: Centralized Order Cancellation & Statutory Refund */}
      {cancelOrderModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[70] flex items-center justify-center bg-[#040B1A]/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg rounded-2xl surface-card border border-theme p-6 space-y-5 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-theme pb-4">
              <div>
                <span className="text-[10px] uppercase font-bold ink-danger tracking-wider block">
                  Statutory Consignment Cancellation &amp; Refund
                </span>
                <h3 className="font-semibold ink-primary text-base">
                  Cancel Consignment: {cancelOrderModal.orderNumber}
                </h3>
                <p className="text-xs ink-secondary">
                  Patron: <strong className="ink-primary">{cancelOrderModal.customerName}</strong> · Paid: <strong className="ink-primary font-mono">{formatPrice(cancelOrderModal.amountPaidRupees)}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCancelOrderModal(null)}
                className="ink-secondary hover:opacity-90 text-lg p-1"
              >
                ✕
              </button>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await handleCancelOrder(
                  cancelOrderModal.id,
                  cancelOrderReason,
                  cancelOrderUtr,
                  cancelOrderGateway
                );
              }}
              className="space-y-4 text-xs"
            >
              <div>
                <label htmlFor="tav-cancelorderreason-91" className="text-[11px] font-semibold ink-secondary block mb-1">
                  Cancellation Reason / Category *
                </label>
                <select
                  aria-label="cancelOrderReason"
                  name="tav_cancelorderreason_91"
                  id="tav-cancelorderreason-91"
                  value={cancelOrderReason}
                  onChange={(e) => setCancelOrderReason(e.target.value)}
                  className="input-theme w-full rounded-xl border px-3 py-2"
                >
                  <option value="Statutory 7-day grace cooling cancellation (100% Pre-Production Refund)">
                    7-Day Grace Period Cooling (100% Instant Refund before Foundry Casting)
                  </option>
                  <option value="Client requested design change / alteration (Consignment Re-brief)">
                    Client Requested Design Change / Re-briefing
                  </option>
                  <option value="Transit or crating haulage hold (Consignment Withdrawn)">
                    Transit / Crating Logistics Withdrawal
                  </option>
                  <option value="Other commercial cancellation approved by Studio Super Admin">
                    Other Commercial Cancellation (Super Admin Approved)
                  </option>
                </select>
              </div>

              <div>
                <label htmlFor="tav-cancelordergateway-92" className="text-[11px] font-semibold ink-secondary block mb-1">
                  Refund Settlement Channel *
                </label>
                <select
                  aria-label="cancelOrderGateway"
                  name="tav_cancelordergateway_92"
                  id="tav-cancelordergateway-92"
                  value={cancelOrderGateway}
                  onChange={(e) => setCancelOrderGateway(e.target.value as any)}
                  className="input-theme w-full rounded-xl border px-3 py-2"
                >
                  <option value="PHONEPE_REFUND">Original Gateway Reversal (PhonePe Auto-Refund)</option>
                  <option value="BANK_NEFT_DIRECT">Studio Treasury Direct Bank NEFT / Wire Transfer</option>
                </select>
              </div>

              <div>
                <label htmlFor="tav-cancelorderutr-93" className="text-[11px] font-semibold ink-secondary block mb-1">
                  Bank UTR or Gateway Refund Transaction ID (Optional / Auto-Generated)
                </label>
                <input
                  aria-label="cancelOrderUtr"
                  name="tav_cancelorderutr_93"
                  id="tav-cancelorderutr-93"
                  type="text"
                  value={cancelOrderUtr}
                  onChange={(e) => setCancelOrderUtr(e.target.value)}
                  placeholder="e.g. CMS202611209912 or leave empty for auto"
                  className="input-theme w-full rounded-xl border px-3 py-2 font-mono"
                />
              </div>

              <div className="p-3.5 rounded-xl surface-inset border border-theme space-y-1.5 text-[11px]">
                <div className="flex justify-between items-center">
                  <span className="ink-secondary">Statutory GST Rule 53:</span>
                  <span className="ink-success font-semibold font-mono">
                    {deriveCreditNoteNumber(cancelOrderModal.orderNumber)} ✓
                  </span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="ink-secondary">Inventory Restock:</span>
                  <span className="ink-secondary font-medium">
                    {cancelOrderModal.mode === "READY_STOCK" ? "Automated (+ Finished Units)" : "N/A (Made to Order)"}
                  </span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="ink-secondary">Total 100% Refund Outflow:</span>
                  <span className="ink-danger font-mono font-bold text-sm">
                    {formatPrice(cancelOrderModal.amountPaidRupees)}
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-theme">
                <span className="text-[11px] ink-muted">
                  Authorized by: {currentStaff.name}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCancelOrderModal(null)}
                    className="btn-raised btn-raised-neutral px-4 py-2 text-xs font-semibold"
                  >
                    Keep Order Active
                  </button>
                  <button
                    type="submit"
                    disabled={isCancellingOrder}
                    className="btn-raised btn-raised-danger px-5 py-2 font-bold text-xs shadow-md disabled:opacity-50"
                  >
                    {isCancellingOrder ? "Processing Refund..." : "Confirm & Process 100% Refund"}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
