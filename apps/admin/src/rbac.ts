export type StaffRole = "SUPER_ADMIN" | "COMMERCE_ADMIN" | "PRODUCTION_STAFF" | "SUPPORT_STAFF";

/**
 * 6-Workspace Architecture (Centralized)
 *
 * COMMAND_CENTER      — Action hub & executive charts
 * CONSIGNMENTS        — Full order lifecycle, production, cancellations, refunds & CNs
 * CATALOGUE_INVENTORY — Editions, specs (read-only markdown fields), stock ledger & bays
 * FULFILLMENT         — Crating, carriers, AWBs, pincodes & delivery zones
 * CLIENT_CONCIERGE    — Patrons 360 (registered + guest), tickets, RFQs, proposals & communications
 * STUDIO_GOVERNANCE   — Entity profile, team RBAC, platform health & audit trail
 */
export type AdminTabId =
  | "COMMAND_CENTER"
  | "CONSIGNMENTS"
  | "CATALOGUE_INVENTORY"
  | "FULFILLMENT"
  | "CLIENT_CONCIERGE"
  | "STUDIO_GOVERNANCE";

export type AdminAction =
  | "WORKSHOP_RELEASE"
  | "QC_PHOTO_UPLOAD"
  | "DISPATCH_AWB"
  | "INVENTORY_MUTATE"
  | "ORDER_REFUND_MANAGE"
  | "ORDER_CANCEL"
  | "PROPOSAL_CREATE_REVISE"
  | "TICKET_MANAGE"
  | "CATALOGUE_MUTATE"
  | "PINCODES_MUTATE"
  | "SETTINGS_MUTATE"
  | "AUDIT_VIEW";

/**
 * Workspace accessibility map per staff role.
 */
export const ROLE_TAB_PERMISSIONS: Record<StaffRole, AdminTabId[]> = {
  SUPER_ADMIN: [
    "COMMAND_CENTER",
    "CONSIGNMENTS",
    "CATALOGUE_INVENTORY",
    "FULFILLMENT",
    "CLIENT_CONCIERGE",
    "STUDIO_GOVERNANCE",
  ],
  COMMERCE_ADMIN: [
    "COMMAND_CENTER",
    "CONSIGNMENTS",
    "CATALOGUE_INVENTORY",
    "FULFILLMENT",
    "CLIENT_CONCIERGE",
  ],
  PRODUCTION_STAFF: [
    "COMMAND_CENTER",
    "CONSIGNMENTS",
    "CATALOGUE_INVENTORY",
    "FULFILLMENT",
  ],
  SUPPORT_STAFF: [
    "COMMAND_CENTER",
    "CONSIGNMENTS",
    "CLIENT_CONCIERGE",
  ],
};

/**
 * Granular action execution permission map per role.
 */
export const ROLE_ACTION_PERMISSIONS: Record<StaffRole, AdminAction[]> = {
  SUPER_ADMIN: [
    "WORKSHOP_RELEASE",
    "QC_PHOTO_UPLOAD",
    "DISPATCH_AWB",
    "INVENTORY_MUTATE",
    "ORDER_REFUND_MANAGE",
    "ORDER_CANCEL",
    "PROPOSAL_CREATE_REVISE",
    "TICKET_MANAGE",
    "CATALOGUE_MUTATE",
    "PINCODES_MUTATE",
    "SETTINGS_MUTATE",
    "AUDIT_VIEW",
  ],
  COMMERCE_ADMIN: [
    "DISPATCH_AWB",
    "INVENTORY_MUTATE",
    "ORDER_REFUND_MANAGE",
    "ORDER_CANCEL",
    "PROPOSAL_CREATE_REVISE",
    "CATALOGUE_MUTATE",
    "PINCODES_MUTATE",
    "AUDIT_VIEW",
  ],
  PRODUCTION_STAFF: [
    "WORKSHOP_RELEASE",
    "QC_PHOTO_UPLOAD",
    "DISPATCH_AWB",
    "INVENTORY_MUTATE",
    "AUDIT_VIEW",
  ],
  SUPPORT_STAFF: [
    "TICKET_MANAGE",
    "ORDER_CANCEL",
  ],
};

export function isTabPermitted(role: StaffRole, tabId: AdminTabId): boolean {
  return ROLE_TAB_PERMISSIONS[role]?.includes(tabId) ?? false;
}

export function isActionPermitted(role: StaffRole, action: AdminAction): boolean {
  return ROLE_ACTION_PERMISSIONS[role]?.includes(action) ?? false;
}
