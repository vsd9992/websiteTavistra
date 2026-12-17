import React, { useState, useEffect, useMemo } from "react";
import { StaffRole, isActionPermitted } from "../rbac";
import { useTheme } from "../theme/ThemeContext";
import { ModalFrame } from "./ui/ModalFrame";

export interface ZoneConfig {
  id: string;
  code: string;
  name: string;
  description: string;
  estimatedDaysMin: number;
  estimatedDaysMax: number;
}

export interface PincodeRuleRow {
  id: string;
  pincode: string;
  city: string;
  locality?: string;
  state: string;
  zoneCode: string;
  zoneLabel: string;
  isServiceable: boolean;
  coverageMode?: "STRICT_WHITELIST" | "ALLOW_ALL_IN_PREFIX";
  unserviceableReason?: string;
  source?: string;
  specificity?: "EXACT_6" | "PREFIX_4" | "PREFIX_3" | "PREFIX_2";
  verifiedDate?: string;
}

interface RateRuleRow {
  id: string;
  tierCode: string;
  tierLabel: string;
  maxWeightGrams: number;
  carrierTier: string;
  carrierName: string;
  shippingZoneCode: string;
  feeSlabRupees: number;
}

interface ProductSummary {
  id: string;
  slug: string;
  sku: string;
  title: string;
  weightGrams: number;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  isPublished: boolean;
}

interface ProductOverrideRow {
  id: string;
  productId: string;
  shippingZoneCode: string;
  feeSlabRupees: number;
}

interface LogisticsTabProps {
  staffName: string;
  staffRole?: StaffRole;
  onLogAudit: (action: string, entityType: string, entityId: string, details: string) => void;
  onPincodesUpdated?: (pincodes: PincodeRuleRow[]) => void;
}

export function LogisticsTab({ staffName, staffRole, onLogAudit, onPincodesUpdated }: LogisticsTabProps) {
  const { palette } = useTheme();
  const [subTab, setSubTab] = useState<"PINS" | "SLABS_ZONES" | "PRODUCT_OVERRIDES">("PINS");
  const [loading, setLoading] = useState(true);
  const [statusBanner, setStatusBanner] = useState<{ text: string; isError?: boolean } | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<
    { type: "URBAN_884" } | { type: "DELETE_RULE"; rule: PincodeRuleRow } | null
  >(null);

  const checkPermitted = () => {
    if (staffRole && !isActionPermitted(staffRole, "PINCODES_MUTATE")) {
      notify(`Unauthorized: Role '${staffRole}' cannot modify delivery logistics or PIN codes. Requires Commerce Admin or Super Admin.`, true);
      return false;
    }
    return true;
  };

  // PINs State
  const [pincodes, setPincodes] = useState<PincodeRuleRow[]>([]);
  const [zones, setZones] = useState<ZoneConfig[]>([]);
  const [urbanCandidateCount, setUrbanCandidateCount] = useState(884);
  const [pinSearch, setPinSearch] = useState("");
  const [filterZone, setFilterZone] = useState<string>("ALL");
  const [filterStatus, setFilterStatus] = useState<string>("ALL");
  const [selectedRegionPrefix, setSelectedRegionPrefix] = useState<string | null>(null);
  const [regionChildSearch, setRegionChildSearch] = useState("");
  const [regionChildStatus, setRegionChildStatus] = useState<string>("ALL");
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 25;

  // Live PIN Simulator State
  const [simPin, setSimPin] = useState("");
  const [simResult, setSimResult] = useState<any | null>(null);
  const [simLoading, setSimLoading] = useState(false);

  // Add/Edit PIN Rule Modal
  const [showRuleModal, setShowRuleModal] = useState(false);
  const [ruleForm, setRuleForm] = useState({
    pincodePrefix: "",
    cityLabel: "",
    stateName: "",
    zoneCode: "ZONE_A",
    isServiceable: true,
    coverageMode: "STRICT_WHITELIST" as "STRICT_WHITELIST" | "ALLOW_ALL_IN_PREFIX",
    unserviceableReason: "",
  });

  // 12-Slab & Rate Matrix State
  const [feeSlabs, setFeeSlabs] = useState<number[]>([0, 250, 500, 750, 1000, 1500, 2000, 2500, 3000, 4000, 5000, 7500]);
  const [editingSlabs, setEditingSlabs] = useState<string[]>([]);
  const [rateMatrix, setRateMatrix] = useState<RateRuleRow[]>([]);
  const [products, setProducts] = useState<ProductSummary[]>([]);
  const [productOverrides, setProductOverrides] = useState<ProductOverrideRow[]>([]);
  const [editingZone, setEditingZone] = useState<ZoneConfig | null>(null);

  // Shipping Calculator Simulator State
  const [calcProductId, setCalcProductId] = useState<string>("");
  const [calcPin, setCalcPin] = useState<string>("560001");
  const [calcResult, setCalcResult] = useState<any | null>(null);

  // Visual View Mode: MAP vs DONUT vs PROTOCOL (Default to DONUT for reliable live DB telemetry)
  const [visualMode, setVisualMode] = useState<"MAP" | "DONUT" | "PROTOCOL">("DONUT");
  const [pincodeDonutView, setPincodeDonutView] = useState<"ZONE" | "STATUS">("ZONE");
  const [hoveredPincodeSlice, setHoveredPincodeSlice] = useState<string | null>(null);
  const [hoveredMapRegion, setHoveredMapRegion] = useState<string | null>(null);

  const notify = (text: string, isError = false) => {
    setStatusBanner({ text, isError });
    setTimeout(() => setStatusBanner(null), 5000);
  };

  const loadAll = async () => {
    setLoading(true);
    try {
      const [pinsRes, logRes] = await Promise.all([
        fetch("/api/admin/pincodes"),
        fetch("/api/admin/logistics"),
      ]);

      if (pinsRes.ok) {
        const pinsData = await pinsRes.json();
        setPincodes(pinsData.pincodes || []);
        setZones(pinsData.zones || []);
        if (pinsData.urbanCandidateCount) setUrbanCandidateCount(pinsData.urbanCandidateCount);
        onPincodesUpdated?.(pinsData.pincodes || []);
      }

      if (logRes.ok) {
        const logData = await logRes.json();
        if (Array.isArray(logData.feeSlabs)) {
          setFeeSlabs(logData.feeSlabs);
          setEditingSlabs(logData.feeSlabs.map(String));
        }
        if (Array.isArray(logData.zones)) setZones(logData.zones);
        setRateMatrix(logData.rateMatrix || []);
        setProducts(logData.products || []);
        setProductOverrides(logData.productOverrides || []);
        if (!calcProductId && logData.products?.length > 0) {
          setCalcProductId(logData.products[0].id);
        }
      }
    } catch (err) {
      notify(`Failed to load logistics configuration: ${(err as Error).message}`, true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const REGION_2DIGIT_LABELS: Record<string, { region: string; defaultZone: string }> = {
    "11": { region: "Delhi NCR", defaultZone: "ZONE_A" },
    "12": { region: "Haryana South (Gurgaon / Faridabad)", defaultZone: "ZONE_A" },
    "13": { region: "Haryana North (Ambala / Karnal)", defaultZone: "ZONE_B" },
    "14": { region: "Punjab (Ludhiana / Amritsar)", defaultZone: "ZONE_B" },
    "15": { region: "Punjab West (Bathinda)", defaultZone: "ZONE_B" },
    "16": { region: "Chandigarh / Mohali", defaultZone: "ZONE_B" },
    "17": { region: "Himachal Pradesh (Shimla / Kullu)", defaultZone: "ZONE_B" },
    "18": { region: "Jammu & Kashmir (Jammu)", defaultZone: "ZONE_E" },
    "19": { region: "Kashmir & Ladakh (Srinagar / Leh)", defaultZone: "ZONE_E" },
    "20": { region: "Western UP NCR (Noida / Ghaziabad)", defaultZone: "ZONE_A" },
    "22": { region: "Uttar Pradesh (Lucknow / Varanasi)", defaultZone: "ZONE_B" },
    "24": { region: "Uttarakhand / Rohilkhand (Dehradun)", defaultZone: "ZONE_B" },
    "25": { region: "Western UP (Meerut)", defaultZone: "ZONE_B" },
    "28": { region: "Uttar Pradesh (Agra / Mathura)", defaultZone: "ZONE_B" },
    "30": { region: "Rajasthan (Jaipur)", defaultZone: "ZONE_B" },
    "38": { region: "Gujarat (Ahmedabad / Gandhinagar)", defaultZone: "ZONE_C" },
    "39": { region: "Gujarat South (Surat / Vadodara)", defaultZone: "ZONE_C" },
    "40": { region: "Maharashtra (Mumbai / Thane)", defaultZone: "ZONE_C" },
    "41": { region: "Maharashtra (Pune / Nashik)", defaultZone: "ZONE_C" },
    "44": { region: "Maharashtra East (Nagpur)", defaultZone: "ZONE_D" },
    "45": { region: "Madhya Pradesh (Indore)", defaultZone: "ZONE_D" },
    "46": { region: "Madhya Pradesh (Bhopal)", defaultZone: "ZONE_D" },
    "50": { region: "Telangana (Hyderabad)", defaultZone: "ZONE_C" },
    "56": { region: "Karnataka (Bengaluru)", defaultZone: "ZONE_C" },
    "60": { region: "Tamil Nadu (Chennai)", defaultZone: "ZONE_C" },
    "64": { region: "Tamil Nadu (Coimbatore)", defaultZone: "ZONE_D" },
    "68": { region: "Kerala (Kochi / Ernakulam)", defaultZone: "ZONE_D" },
    "70": { region: "West Bengal (Kolkata)", defaultZone: "ZONE_C" },
    "75": { region: "Odisha (Bhubaneswar)", defaultZone: "ZONE_D" },
    "78": { region: "Assam (Guwahati)", defaultZone: "ZONE_E" },
    "79": { region: "North-East India", defaultZone: "ZONE_E" },
    "80": { region: "Bihar (Patna)", defaultZone: "ZONE_D" },
  };

  interface RegionGroup {
    prefix2: string;
    regionName: string;
    stateName: string;
    zoneCode: string;
    regionRule: PincodeRuleRow | null;
    subPrefixes: PincodeRuleRow[];
    exactPins: PincodeRuleRow[];
    activeCount: number;
    disabledCount: number;
    isRegionActive: boolean;
    coverageMode: "STRICT_WHITELIST" | "ALLOW_ALL_IN_PREFIX";
  }

  // Group all DB PIN rules by 2-digit postal region
  const regionGroups = useMemo<RegionGroup[]>(() => {
    const map = new Map<string, PincodeRuleRow[]>();
    for (const p of pincodes) {
      const p2 = p.pincode.slice(0, 2);
      if (!map.has(p2)) map.set(p2, []);
      map.get(p2)!.push(p);
    }

    const groups: RegionGroup[] = [];
    for (const [p2, rows] of map.entries()) {
      const regionRule = rows.find((r) => r.pincode === p2) || null;
      const subPrefixes = rows.filter((r) => r.pincode.length > 2 && r.pincode.length < 6);
      const exactPins = rows.filter((r) => r.pincode.length === 6);
      const activeCount = exactPins.filter((r) => r.isServiceable).length;
      const disabledCount = exactPins.filter((r) => !r.isServiceable).length;
      const meta = REGION_2DIGIT_LABELS[p2];

      const zoneCode =
        regionRule?.zoneCode ||
        exactPins[0]?.zoneCode ||
        subPrefixes[0]?.zoneCode ||
        meta?.defaultZone ||
        "ZONE_D";
      const stateName =
        regionRule?.state ||
        exactPins[0]?.state ||
        subPrefixes[0]?.state ||
        meta?.region ||
        "India";
      const regionName =
        meta?.region ||
        regionRule?.city ||
        regionRule?.state ||
        stateName;

      groups.push({
        prefix2: p2,
        regionName,
        stateName,
        zoneCode,
        regionRule,
        subPrefixes,
        exactPins,
        activeCount,
        disabledCount,
        isRegionActive: regionRule ? regionRule.isServiceable : true,
        coverageMode: regionRule?.coverageMode || "STRICT_WHITELIST",
      });
    }

    return groups.sort((a, b) => a.prefix2.localeCompare(b.prefix2));
  }, [pincodes]);

  // Filtered Regions on Level 1 Main List
  const filteredRegions = useMemo(() => {
    const q = pinSearch.trim().toLowerCase();
    return regionGroups.filter((g) => {
      if (filterZone !== "ALL" && g.zoneCode !== filterZone) return false;
      if (filterStatus === "ACTIVE" && !g.isRegionActive) return false;
      if (filterStatus === "DISABLED" && g.isRegionActive) return false;

      if (!q) return true;
      if (
        g.prefix2.includes(q) ||
        g.regionName.toLowerCase().includes(q) ||
        g.stateName.toLowerCase().includes(q) ||
        g.zoneCode.toLowerCase().includes(q)
      ) {
        return true;
      }
      return (
        g.subPrefixes.some((sp) => sp.pincode.includes(q) || sp.city.toLowerCase().includes(q)) ||
        g.exactPins.some(
          (ep) =>
            ep.pincode.includes(q) ||
            ep.city.toLowerCase().includes(q) ||
            (ep.locality || "").toLowerCase().includes(q)
        )
      );
    });
  }, [regionGroups, pinSearch, filterZone, filterStatus]);

  const activeRegionGroup = useMemo(
    () => regionGroups.find((g) => g.prefix2 === selectedRegionPrefix) || null,
    [regionGroups, selectedRegionPrefix]
  );

  // Scoped 6-digit PINs inside active Region (Level 2)
  const filteredRegionExactPins = useMemo(() => {
    if (!activeRegionGroup) return [];
    const q = regionChildSearch.trim().toLowerCase();
    return activeRegionGroup.exactPins.filter((p) => {
      if (regionChildStatus === "ACTIVE" && !p.isServiceable) return false;
      if (regionChildStatus === "DISABLED" && p.isServiceable) return false;
      if (!q) return true;
      return (
        p.pincode.includes(q) ||
        p.city.toLowerCase().includes(q) ||
        (p.locality || "").toLowerCase().includes(q)
      );
    });
  }, [activeRegionGroup, regionChildSearch, regionChildStatus]);

  const totalPages = Math.max(1, Math.ceil(filteredRegionExactPins.length / PAGE_SIZE));
  const pagedRegionPins = filteredRegionExactPins.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  useEffect(() => {
    setPage(1);
  }, [selectedRegionPrefix, regionChildSearch, regionChildStatus]);

  const openRegionDetail = (prefix2: string, initialSearch = "") => {
    setSelectedRegionPrefix(prefix2);
    setRegionChildSearch(initialSearch);
    setRegionChildStatus("ALL");
    setPage(1);
  };

  // Toggle or create a 2-digit Region rule cleanly
  const handleToggleRegionPause = async (group: RegionGroup) => {
    if (!checkPermitted()) return;
    const nextActive = !group.isRegionActive;
    try {
      if (group.regionRule) {
        await handleTogglePin(group.regionRule);
      } else {
        const res = await fetch("/api/admin/pincodes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "UPSERT_RULE",
            pincodePrefix: group.prefix2,
            cityLabel: group.regionName,
            stateName: group.stateName,
            zoneCode: group.zoneCode,
            isServiceable: nextActive,
            coverageMode: group.coverageMode,
            unserviceableReason: nextActive
              ? ""
              : `Deliveries to ${group.regionName} (${group.prefix2}xxxx) temporarily suspended by Studio Logistics.`,
            staffName,
          }),
        });
        if (!res.ok) throw new Error("Failed to update region rule");
        notify(`Region ${group.prefix2} (${group.regionName}) marked ${nextActive ? "Active" : "Paused"}.`);
        await loadAll();
      }
    } catch (err) {
      notify((err as Error).message, true);
    }
  };

  // Update 2-digit Region Zone or Coverage Policy
  const handleUpdateRegionPolicy = async (
    group: RegionGroup,
    updates: { zoneCode?: string; coverageMode?: "STRICT_WHITELIST" | "ALLOW_ALL_IN_PREFIX" }
  ) => {
    if (!checkPermitted()) return;
    try {
      if (group.regionRule) {
        const res = await fetch("/api/admin/pincodes", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: group.regionRule.id,
            ...updates,
            staffName,
          }),
        });
        if (!res.ok) throw new Error("Failed to update region policy");
      } else {
        const res = await fetch("/api/admin/pincodes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "UPSERT_RULE",
            pincodePrefix: group.prefix2,
            cityLabel: group.regionName,
            stateName: group.stateName,
            zoneCode: updates.zoneCode || group.zoneCode,
            isServiceable: group.isRegionActive,
            coverageMode: updates.coverageMode || group.coverageMode,
            staffName,
          }),
        });
        if (!res.ok) throw new Error("Failed to save region policy");
      }
      notify(`Updated policy for Region ${group.prefix2} (${group.regionName}).`);
      await loadAll();
    } catch (err) {
      notify((err as Error).message, true);
    }
  };

  // PIN Simulator
  const handleSimulatePin = async () => {
    const clean = simPin.replace(/\D/g, "");
    if (clean.length !== 6) {
      notify("Enter a full 6-digit PIN code to simulate hierarchy resolution.", true);
      return;
    }
    setSimLoading(true);
    try {
      const res = await fetch(`/api/pincodes/check?pincode=${clean}`);
      if (res.ok) {
        const data = await res.json();
        setSimResult(data);
      } else {
        notify("Failed to resolve PIN simulation", true);
      }
    } finally {
      setSimLoading(false);
    }
  };

  const openModalForPin = (pinData?: Partial<typeof ruleForm>) => {
    setRuleForm({
      pincodePrefix: pinData?.pincodePrefix || "",
      cityLabel: pinData?.cityLabel || "",
      stateName: pinData?.stateName || "",
      zoneCode: pinData?.zoneCode || "ZONE_A",
      isServiceable: pinData?.isServiceable !== undefined ? pinData.isServiceable : true,
      coverageMode: pinData?.coverageMode || "STRICT_WHITELIST",
      unserviceableReason: pinData?.unserviceableReason || "",
    });
    setShowRuleModal(true);
  };

  const handleSavePinRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkPermitted()) return;
    try {
      const res = await fetch("/api/admin/pincodes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "UPSERT_RULE",
          ...ruleForm,
          staffName,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save rule");

      notify(`Saved PIN rule '${ruleForm.pincodePrefix}' cleanly.`);
      onLogAudit("PINCODE_RULE_UPSERT", "PincodeRange", ruleForm.pincodePrefix, `Configured rule for ${ruleForm.pincodePrefix} -> ${ruleForm.zoneCode}`);
      setShowRuleModal(false);
      await loadAll();
      if (simPin === ruleForm.pincodePrefix) handleSimulatePin();
    } catch (err) {
      notify((err as Error).message, true);
    }
  };

  const handleImportUrban884 = async (confirmed = false) => {
    if (!checkPermitted()) return;
    if (!confirmed) {
      setPendingConfirm({ type: "URBAN_884" });
      return;
    }
    setPendingConfirm(null);
    try {
      const res = await fetch("/api/admin/pincodes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "IMPORT_URBAN_884", staffName }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Import failed");
      notify(data.message || `Imported ${data.insertedCount} urban PINs.`);
      onLogAudit("PINCODE_URBAN_884_IMPORT", "PincodeRange", "BATCH_884", data.message || "Imported 884 urban hub PINs");
      await loadAll();
    } catch (err) {
      notify((err as Error).message, true);
    }
  };

  const handleTogglePin = async (rule: PincodeRuleRow) => {
    if (!checkPermitted()) return;
    const nextState = !rule.isServiceable;
    setPincodes((prev) => prev.map((p) => (p.id === rule.id ? { ...p, isServiceable: nextState } : p)));
    try {
      const res = await fetch("/api/admin/pincodes", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: rule.id,
          isServiceable: nextState,
          staffName,
        }),
      });
      if (!res.ok) throw new Error("Update failed");
      onLogAudit("PINCODE_SERVICEABILITY_TOGGLE", "PincodeRange", rule.pincode, `${rule.pincode} -> ${nextState ? "Serviceable" : "Disabled"}`);
      notify(`PIN rule '${rule.pincode}' marked ${nextState ? "Serviceable" : "Disabled"}.`);
    } catch {
      setPincodes((prev) => prev.map((p) => (p.id === rule.id ? { ...p, isServiceable: rule.isServiceable } : p)));
      notify("Failed to toggle PIN serviceability.", true);
    }
  };

  const handleChangePinZone = async (rule: PincodeRuleRow, newZone: string) => {
    if (!checkPermitted()) return;
    try {
      const res = await fetch("/api/admin/pincodes", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: rule.id, zoneCode: newZone, staffName }),
      });
      if (!res.ok) throw new Error("Zone update failed");
      notify(`Reassigned '${rule.pincode}' to ${newZone}.`);
      await loadAll();
    } catch (err) {
      notify((err as Error).message, true);
    }
  };

  const handleDeleteRule = async (rule: PincodeRuleRow, confirmed = false) => {
    if (!checkPermitted()) return;
    if (!confirmed) {
      setPendingConfirm({ type: "DELETE_RULE", rule });
      return;
    }
    setPendingConfirm(null);
    try {
      const res = await fetch(`/api/admin/pincodes?id=${rule.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Delete failed");
      notify(`Deleted PIN rule '${rule.pincode}'.`);
      onLogAudit("PINCODE_RULE_DELETE", "PincodeRange", rule.pincode, `Deleted override ${rule.pincode}`);
      await loadAll();
    } catch (err) {
      notify((err as Error).message, true);
    }
  };

  // Save 12 Slabs
  const handleSaveSlabs = async () => {
    if (!checkPermitted()) return;
    const nums = editingSlabs.map((s) => Number(s));
    if (nums.length !== 12 || nums.some((n) => isNaN(n) || n < 0)) {
      notify("All 12 slab values must be valid non-negative INR amounts.", true);
      return;
    }
    try {
      const res = await fetch("/api/admin/logistics", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "UPDATE_SLABS", slabs: nums, staffName }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setFeeSlabs(data.feeSlabs);
      setEditingSlabs(data.feeSlabs.map(String));
      notify("12-Slab Fee Ladder updated in PostgreSQL.");
      onLogAudit("DELIVERY_SLABS_UPDATE", "SystemSetting", "DELIVERY_FEE_SLABS", `Slabs updated: ${data.feeSlabs.join(", ")}`);
    } catch (err) {
      notify((err as Error).message, true);
    }
  };

  // Update Matrix Cell
  const handleUpdateMatrixCell = async (tierCode: string, shippingZoneCode: string, feeSlabRupees: number) => {
    if (!checkPermitted()) return;
    setRateMatrix((prev) =>
      prev.map((r) =>
        r.tierCode === tierCode && r.shippingZoneCode === shippingZoneCode
          ? { ...r, feeSlabRupees }
          : r
      )
    );
    try {
      const res = await fetch("/api/admin/logistics", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "UPDATE_RATE_RULE",
          tierCode,
          shippingZoneCode,
          feeSlabRupees,
          staffName,
        }),
      });
      if (!res.ok) throw new Error("Failed to update matrix cell");
      notify(`Updated ${tierCode} × ${shippingZoneCode} -> ₹${feeSlabRupees.toLocaleString("en-IN")}`);
    } catch (err) {
      notify((err as Error).message, true);
      await loadAll();
    }
  };

  // Update Zone Config
  const handleSaveZone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkPermitted()) return;
    if (!editingZone) return;
    try {
      const res = await fetch("/api/admin/logistics", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "UPDATE_ZONE",
          ...editingZone,
          staffName,
        }),
      });
      if (!res.ok) throw new Error("Failed to update zone");
      notify(`Updated ${editingZone.code} configuration.`);
      setEditingZone(null);
      await loadAll();
    } catch (err) {
      notify((err as Error).message, true);
    }
  };

  // Set Product Zone Override
  const handleSetProductOverride = async (productId: string, zoneCode: string, valueStr: string) => {
    if (!checkPermitted()) return;
    const feeSlabRupees = valueStr === "AUTO" ? null : Number(valueStr);
    try {
      const res = await fetch("/api/admin/logistics", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SET_PRODUCT_OVERRIDE",
          productId,
          shippingZoneCode: zoneCode,
          feeSlabRupees,
          staffName,
        }),
      });
      if (!res.ok) throw new Error("Failed to save product override");
      notify(
        feeSlabRupees === null
          ? `Cleared ${zoneCode} override (reverted to Weight Matrix).`
          : `Set ${zoneCode} delivery slab to ₹${feeSlabRupees.toLocaleString("en-IN")}.`
      );
      await loadAll();
    } catch (err) {
      notify((err as Error).message, true);
    }
  };

  // Live Fee Previewer
  const handleCalculatePreview = async () => {
    const prod = products.find((p) => p.id === calcProductId);
    if (!prod || !/^\d{6}$/.test(calcPin)) {
      notify("Select a product and enter a valid 6-digit PIN code.", true);
      return;
    }
    try {
      const res = await fetch("/api/shipping/calculate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pincode: calcPin,
          items: [
            {
              productId: prod.id,
              slug: prod.slug,
              title: prod.title,
              quantity: 1,
              priceRupees: 10000,
              weightGrams: prod.weightGrams,
              lengthMm: prod.lengthMm,
              widthMm: prod.widthMm,
              heightMm: prod.heightMm,
            },
          ],
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setCalcResult(data);
      }
    } catch (err) {
      notify((err as Error).message, true);
    }
  };

  // Group matrix rules by tierCode
  const matrixTiers = useMemo(() => {
    const map = new Map<string, { tierCode: string; tierLabel: string; carrierName: string; maxWeightGrams: number; byZone: Record<string, number> }>();
    for (const r of rateMatrix) {
      if (!map.has(r.tierCode)) {
        map.set(r.tierCode, {
          tierCode: r.tierCode,
          tierLabel: r.tierLabel,
          carrierName: r.carrierName,
          maxWeightGrams: r.maxWeightGrams,
          byZone: {},
        });
      }
      map.get(r.tierCode)!.byZone[r.shippingZoneCode] = r.feeSlabRupees;
    }
    return Array.from(map.values()).sort((a, b) => a.maxWeightGrams - b.maxWeightGrams);
  }, [rateMatrix]);

  // Interactive India Map Regional Territories (spaced cleanly for zero overlap at cardW=126 x cardH=46)
  const INDIA_MAP_REGIONS = [
    { prefix2: "19", label: "Kashmir & Ladakh", state: "Ladakh", zone: "ZONE_E", x: 350, y: 48 },
    { prefix2: "18", label: "Jammu", state: "J&K", zone: "ZONE_E", x: 185, y: 108 },
    { prefix2: "17", label: "Himachal Pradesh", state: "Himachal", zone: "ZONE_B", x: 350, y: 108 },
    { prefix2: "24", label: "Uttarakhand", state: "Uttarakhand", zone: "ZONE_B", x: 515, y: 108 },
    { prefix2: "14", label: "Punjab (Ludhiana)", state: "Punjab", zone: "ZONE_B", x: 185, y: 168 },
    { prefix2: "13", label: "Haryana North", state: "Haryana", zone: "ZONE_B", x: 350, y: 168 },
    { prefix2: "11", label: "Delhi NCR", state: "Delhi Hub", zone: "ZONE_A", x: 350, y: 228, hub: true },
    { prefix2: "22", label: "Uttar Pradesh", state: "UP", zone: "ZONE_B", x: 515, y: 228 },
    { prefix2: "30", label: "Rajasthan (Jaipur)", state: "Rajasthan", zone: "ZONE_B", x: 185, y: 248 },
    { prefix2: "80", label: "Bihar (Patna)", state: "Bihar", zone: "ZONE_D", x: 645, y: 288 },
    { prefix2: "78", label: "Assam & NE", state: "Assam", zone: "ZONE_E", x: 785, y: 228 },
    { prefix2: "38", label: "Gujarat (Ahmedabad)", state: "Gujarat", zone: "ZONE_C", x: 125, y: 355 },
    { prefix2: "45", label: "Madhya Pradesh", state: "MP", zone: "ZONE_D", x: 350, y: 335 },
    { prefix2: "70", label: "West Bengal (Kolkata)", state: "Kolkata", zone: "ZONE_C", x: 675, y: 365 },
    { prefix2: "75", label: "Odisha (Bhubaneswar)", state: "Odisha", zone: "ZONE_D", x: 590, y: 445 },
    { prefix2: "40", label: "Maharashtra (Mumbai)", state: "Mumbai/Pune", zone: "ZONE_C", x: 175, y: 445 },
    { prefix2: "44", label: "Maharashtra East", state: "Nagpur", zone: "ZONE_D", x: 365, y: 420 },
    { prefix2: "50", label: "Telangana (Hyderabad)", state: "Hyderabad", zone: "ZONE_C", x: 385, y: 505 },
    { prefix2: "56", label: "Karnataka (Bengaluru)", state: "Bengaluru", zone: "ZONE_C", x: 250, y: 585 },
    { prefix2: "60", label: "Tamil Nadu (Chennai)", state: "Chennai", zone: "ZONE_C", x: 445, y: 585 },
    { prefix2: "68", label: "Kerala (Kochi)", state: "Kerala", zone: "ZONE_D", x: 250, y: 665 },
    { prefix2: "64", label: "TN South (Coimbatore)", state: "Tamil Nadu", zone: "ZONE_D", x: 445, y: 665 },
  ];

  const prefixCount = pincodes.filter((p) => p.pincode.length < 6).length;
  const exactPinCount = pincodes.filter((p) => p.pincode.length === 6).length;
  const suspendedCount = pincodes.filter((p) => !p.isServiceable).length;
  const serviceableCount = pincodes.filter((p) => p.isServiceable).length;

  // Donut data computation (100% mathematically consistent)
  const pincodeDonutData = useMemo(() => {
    if (pincodeDonutView === "ZONE") {
      const zoneCounts: Record<string, number> = {
        ZONE_A: 0,
        ZONE_B: 0,
        ZONE_C: 0,
        ZONE_D: 0,
        ZONE_E: 0,
      };
      pincodes.forEach((p) => {
        const code = p.zoneCode || "ZONE_D";
        zoneCounts[code] = (zoneCounts[code] || 0) + 1;
      });

      const zoneColorMap: Record<string, string> = {
        ZONE_A: palette.camel,
        ZONE_B: palette.sky,
        ZONE_C: palette.emerald,
        ZONE_D: palette.slate,
        ZONE_E: palette.rose,
      };

      const slices = Object.entries(zoneCounts).map(([code, count]) => {
        const zoneObj = zones.find((z) => z.code === code);
        return {
          id: code,
          label: zoneObj ? `${zoneObj.code} (${zoneObj.name})` : code,
          count,
          color: zoneColorMap[code] || palette.fog,
          filterKey: code,
        };
      }).filter((s) => s.count > 0);

      const sumCount = slices.reduce((acc, s) => acc + s.count, 0) || 1;
      return {
        slices: slices.map((s) => ({
          ...s,
          pct: Math.round((s.count / sumCount) * 100),
        })),
        totalCount: sumCount,
        title: "Postal Rules across 5 Shipping Zones",
        centerNumber: sumCount,
        centerLabel: "PIN Rules",
      };
    } else {
      const slices = [
        { id: "SERVICEABLE", label: "Serviceable (Active Whitelist)", count: serviceableCount, color: palette.emerald, filterKey: "ACTIVE" },
        { id: "SUSPENDED", label: "Suspended / Blocked", count: suspendedCount, color: palette.rose, filterKey: "DISABLED" },
      ].filter((s) => s.count > 0);

      const sumCount = slices.reduce((acc, s) => acc + s.count, 0) || 1;
      return {
        slices: slices.map((s) => ({
          ...s,
          pct: Math.round((s.count / sumCount) * 100),
        })),
        totalCount: sumCount,
        title: "Whitelist Serviceability Health",
        centerNumber: sumCount,
        centerLabel: "Verified Coverage",
      };
    }
  }, [pincodes, zones, pincodeDonutView, serviceableCount, suspendedCount, palette]);

  return (
    <div className="space-y-6">
      {/* Header & Sub-Navigation */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-theme pb-4">
        <div>
          <h2 className="text-base font-bold ink-primary">Logistics, Nested PIN Governance &amp; 12-Slab Engine</h2>
          <p className="text-xs ink-secondary">
            Manage 3-tier hierarchical PIN rules (Region Prefix → District Hub → Exact 6-Digit PIN), the DB-backed 12-slab ladder, and product zone slabs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 surface-inset p-1.5 rounded-xl">
          <button
            type="button"
            onClick={() => setSubTab("PINS")}
            className={`btn-raised px-3.5 py-1.5 text-xs ${
              subTab === "PINS" ? "btn-raised-primary" : "btn-raised-neutral"
            }`}
          >
            PIN Hierarchy ({pincodes.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab("SLABS_ZONES")}
            className={`btn-raised px-3.5 py-1.5 text-xs ${
              subTab === "SLABS_ZONES" ? "btn-raised-primary" : "btn-raised-neutral"
            }`}
          >
            12 Slabs &amp; Zone Matrix
          </button>
          <button
            type="button"
            onClick={() => setSubTab("PRODUCT_OVERRIDES")}
            className={`btn-raised px-3.5 py-1.5 text-xs ${
              subTab === "PRODUCT_OVERRIDES" ? "btn-raised-primary" : "btn-raised-neutral"
            }`}
          >
            Product Zone Slabs
          </button>
        </div>
      </div>

      {statusBanner && (
        <div
          className={`p-3 rounded-xl text-xs font-medium ${
            statusBanner.isError ? "badge-danger" : "badge-success"
          }`}
        >
          {statusBanner.text}
        </div>
      )}

      {pendingConfirm && (
        <div className="p-3.5 rounded-xl surface-card border-theme-strong flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <p className="ink-primary font-medium">
            {pendingConfirm.type === "URBAN_884"
              ? `Import up to ${urbanCandidateCount} curated urban 6-digit PIN codes into PostgreSQL? Existing custom rules will be preserved.`
              : `Delete rule '${pendingConfirm.rule.pincode}'? Nested PINs matching this prefix will inherit the parent prefix or fallback.`}
          </p>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setPendingConfirm(null)}
              className="btn-raised btn-raised-neutral px-3 py-1.5 text-xs"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() =>
                pendingConfirm.type === "URBAN_884"
                  ? handleImportUrban884(true)
                  : handleDeleteRule(pendingConfirm.rule, true)
              }
              className={`btn-raised px-3 py-1.5 text-xs ${
                pendingConfirm.type === "DELETE_RULE" ? "btn-raised-danger" : "btn-raised-primary"
              }`}
            >
              {pendingConfirm.type === "DELETE_RULE" ? "Confirm Delete" : "Confirm Import"}
            </button>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-TAB 1: HIERARCHICAL PIN DIRECTORY & SIMULATOR                 */}
      {/* ================================================================= */}
      {subTab === "PINS" && (
        <div className="space-y-6">
          {/* 4 Top Metric Pulse Cards */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="p-4 rounded-2xl surface-card">
              <span className="text-[10px] uppercase font-bold ink-secondary tracking-wider block">Registered PIN Rules</span>
              <span className="text-2xl font-mono font-bold ink-primary mt-1 block">
                {pincodes.length}
              </span>
              <div className="text-[11px] ink-secondary mt-0.5 flex items-center justify-between">
                <span>{exactPinCount} Exact · {prefixCount} Prefixes</span>
                <span className="ink-accent font-semibold">Hierarchical</span>
              </div>
            </div>

            <div className="p-4 rounded-2xl surface-card">
              <span className="text-[10px] uppercase font-bold ink-secondary tracking-wider block">Whitelist Health</span>
              <span className="text-2xl font-mono font-bold ink-success mt-1 block">
                {pincodes.length > 0 ? Math.round((serviceableCount / pincodes.length) * 100) : 100}%
              </span>
              <div className="text-[11px] ink-secondary mt-0.5 flex items-center justify-between">
                <span>{serviceableCount} Serviceable</span>
                <span className={suspendedCount > 0 ? "ink-warning font-semibold" : "ink-success font-semibold"}>
                  {suspendedCount} Suspended
                </span>
              </div>
            </div>

            <div className="p-4 rounded-2xl surface-card">
              <span className="text-[10px] uppercase font-bold ink-secondary tracking-wider block">Commercial Shipping Zones</span>
              <span className="text-2xl font-mono font-bold ink-info mt-1 block">
                {zones.length} Zones
              </span>
              <div className="text-[11px] ink-secondary mt-0.5 flex items-center justify-between">
                <span>Zone A through Zone E</span>
                <span className="ink-info font-semibold">Ex-Delhi Hub</span>
              </div>
            </div>

            <div className="p-4 rounded-2xl surface-card">
              <span className="text-[10px] uppercase font-bold ink-secondary tracking-wider block">12-Slab Fee Ladder</span>
              <span className="text-lg font-mono font-bold ink-primary mt-1.5 block truncate">
                ₹{feeSlabs[0] ?? 0} – ₹{(feeSlabs[feeSlabs.length - 1] ?? 7500).toLocaleString("en-IN")}
              </span>
              <div className="text-[11px] ink-secondary mt-0.5 flex items-center justify-between">
                <span>Origins: 110062, 110019</span>
                <span className="ink-success font-semibold">Approved</span>
              </div>
            </div>
          </div>

          {/* Visual Section: Interactive India Map / Donut / Protocol Switcher (Collapses on Region Drill-down) */}
          {!activeRegionGroup && (
            <div className="p-5 rounded-2xl surface-card space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-theme pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-xs uppercase font-bold ink-accent tracking-wider">
                    {visualMode === "MAP"
                      ? "Interactive India Delivery Zones Map"
                      : visualMode === "DONUT"
                      ? pincodeDonutData.title
                      : "Studio Delivery Governance Protocol (TAV-04)"}
                  </h3>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold badge-success">
                    {visualMode === "MAP" ? "22 Regional Postal Nodes" : "Live DB Telemetry"}
                  </span>
                </div>
                <p className="text-[11px] ink-secondary mt-0.5">
                  {visualMode === "MAP"
                    ? "Click any regional node or state card to drill down into its exact 6-digit PIN codes."
                    : visualMode === "DONUT"
                    ? "Interactive mathematical distribution of postal rules across commercial shipping zones."
                    : "Statutory governance rules protecting bespoke solid-brass luxury freight."}
                </p>
              </div>

              {/* View Switcher Controls */}
              <div className="flex items-center gap-1.5 surface-inset p-1 rounded-xl shrink-0">
                <button
                  type="button"
                  onClick={() => setVisualMode("MAP")}
                  className={`btn-raised px-3 py-1.5 text-xs flex items-center gap-1.5 ${
                    visualMode === "MAP" ? "btn-raised-camel" : "btn-raised-neutral"
                  }`}
                >
                  <span>🗺</span>
                  <span>India Map</span>
                </button>
                <button
                  type="button"
                  onClick={() => setVisualMode("DONUT")}
                  className={`btn-raised px-3 py-1.5 text-xs flex items-center gap-1.5 ${
                    visualMode === "DONUT" ? "btn-raised-camel" : "btn-raised-neutral"
                  }`}
                >
                  <span>📊</span>
                  <span>Zones Donut</span>
                </button>
                <button
                  type="button"
                  onClick={() => setVisualMode("PROTOCOL")}
                  className={`btn-raised px-3 py-1.5 text-xs flex items-center gap-1.5 ${
                    visualMode === "PROTOCOL" ? "btn-raised-camel" : "btn-raised-neutral"
                  }`}
                >
                  <span>📋</span>
                  <span>Protocol</span>
                </button>
              </div>
            </div>

            {/* VIEW 1: INTERACTIVE MAP OF INDIA */}
            {visualMode === "MAP" && (
              <div className="space-y-4">
                <div className="relative rounded-2xl surface-inset p-4 overflow-hidden">
                  <svg
                    viewBox="0 0 880 730"
                    className="w-full h-auto select-none"
                    style={{ minHeight: "420px", maxHeight: "680px" }}
                  >
                    <defs>
                      <linearGradient id="hubPulse" x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stopColor={palette.hubFill} stopOpacity="0.4" />
                        <stop offset="100%" stopColor={palette.hubFill} stopOpacity="0" />
                      </linearGradient>
                      <radialGradient id="hubBeacon" cx="50%" cy="50%" r="50%">
                        <stop offset="0%" stopColor={palette.hubFill} stopOpacity="1" />
                        <stop offset="50%" stopColor={palette.hubFill} stopOpacity="0.5" />
                        <stop offset="100%" stopColor={palette.hubFill} stopOpacity="0" />
                      </radialGradient>
                    </defs>

                    {/* Subtle Coordinate Graticule Grid */}
                    <g opacity="0.2" stroke={palette.gridStroke} strokeWidth="0.6" strokeDasharray="3 3">
                      <line x1="50" y1="120" x2="830" y2="120" />
                      <line x1="50" y1="240" x2="830" y2="240" />
                      <line x1="50" y1="360" x2="830" y2="360" />
                      <line x1="50" y1="480" x2="830" y2="480" />
                      <line x1="50" y1="600" x2="830" y2="600" />
                      <line x1="185" y1="40" x2="185" y2="700" />
                      <line x1="350" y1="40" x2="350" y2="700" />
                      <line x1="515" y1="40" x2="515" y2="700" />
                      <line x1="680" y1="40" x2="680" y2="700" />
                    </g>

                    {/* Geographic Cardinal Label Markers */}
                    <text x="55" y="45" fill={palette.svgSecondaryText} fontSize="10" fontFamily="monospace">NW · 32°N 74°E</text>
                    <text x="745" y="45" fill={palette.svgSecondaryText} fontSize="10" fontFamily="monospace">NE · 28°N 96°E</text>
                    <text x="55" y="705" fill={palette.svgSecondaryText} fontSize="10" fontFamily="monospace">SW · 10°N 72°E</text>
                    <text x="745" y="705" fill={palette.svgSecondaryText} fontSize="10" fontFamily="monospace">SE · 8°N 80°E</text>

                    {/* Transit Corridor Curved Lines connecting Delhi NCR Hub (350, 228) to each region */}
                    {INDIA_MAP_REGIONS.filter((n) => !n.hub).map((n) => {
                      const zoneColors: Record<string, string> = {
                        ZONE_A: palette.camel,
                        ZONE_B: palette.sky,
                        ZONE_C: palette.emerald,
                        ZONE_D: palette.slate,
                        ZONE_E: palette.rose,
                      };
                      const color = zoneColors[n.zone] || palette.slate;
                      const isHovered = hoveredMapRegion === n.prefix2;
                      const midX = (350 + n.x) / 2 + (n.x > 350 ? 15 : -15);
                      const midY = (228 + n.y) / 2 - 10;

                      return (
                        <path
                          key={`corridor-${n.prefix2}`}
                          d={`M 350 228 Q ${midX} ${midY} ${n.x} ${n.y}`}
                          fill="none"
                          stroke={color}
                          strokeWidth={isHovered ? 2.5 : 1.15}
                          strokeDasharray={isHovered ? "none" : "3 3"}
                          opacity={isHovered ? 1 : 0.4}
                          className="transition-all duration-300"
                        />
                      );
                    })}

                    {/* Central Dispatch Hub: Delhi NCR Beacon */}
                    <g transform="translate(350, 228)">
                      <circle cx="0" cy="0" r="32" fill="url(#hubBeacon)" opacity="0.3" className="animate-pulse" />
                      <circle cx="0" cy="0" r="18" fill={palette.hubFill} fillOpacity="0.2" />
                      <circle cx="0" cy="0" r="7" fill={palette.hubFill} stroke={palette.hubStroke} strokeWidth="2" />
                    </g>

                    {/* 22 Interactive Regional Nodes */}
                    {INDIA_MAP_REGIONS.map((n) => {
                      const isHovered = hoveredMapRegion === n.prefix2;
                      const group = regionGroups.find((g) => g.prefix2 === n.prefix2);
                      const activeCount = group ? group.activeCount : 0;
                      const zoneCode = group ? group.zoneCode : n.zone;

                      const zoneColors: Record<string, string> = {
                        ZONE_A: palette.camel,
                        ZONE_B: palette.sky,
                        ZONE_C: palette.emerald,
                        ZONE_D: palette.slate,
                        ZONE_E: palette.rose,
                      };
                      const color = zoneColors[zoneCode] || palette.slate;
                      const cardW = 126;
                      const cardH = 46;

                      return (
                        <g
                          key={n.prefix2}
                          transform={`translate(${n.x - cardW / 2}, ${n.y - cardH / 2})`}
                          className="cursor-pointer transition-all duration-200"
                          onClick={() => openRegionDetail(n.prefix2)}
                          onMouseEnter={() => setHoveredMapRegion(n.prefix2)}
                          onMouseLeave={() => setHoveredMapRegion(null)}
                        >
                          {/* Card Background */}
                          <rect
                            width={cardW}
                            height={cardH}
                            rx="10"
                            fill={isHovered ? palette.cardHoverFill : palette.cardFill}
                            stroke={isHovered ? color : palette.cardStroke}
                            strokeWidth={isHovered ? 2 : 1.15}
                            filter={isHovered ? "drop-shadow(0 4px 10px rgba(7,23,57,0.22))" : "none"}
                          />

                          {/* Left Accent Color Indicator */}
                          <rect
                            x="0"
                            y="0"
                            width="4.5"
                            height={cardH}
                            rx="2"
                            fill={color}
                          />

                          {/* Top Row: 2-Digit Postal Prefix & Zone Badge */}
                          <text x="10" y="15" fill={palette.svgPrimaryText} fontSize="9" fontWeight="bold" fontFamily="monospace">
                            {n.prefix2}xxxx
                          </text>
                          <text x={cardW - 8} y="15" textAnchor="end" fill={palette.svgSecondaryText} fontSize="8" fontWeight="700">
                            {zoneCode.replace("_", " ")}
                          </text>

                          {/* Middle Row: Region / City Label */}
                          <text x="10" y="28.5" fill={palette.svgPrimaryText} fontSize="10" fontWeight="700">
                            {n.label}
                          </text>

                          {/* Bottom Row: Active PIN Count */}
                          <text x="10" y="40" fill={palette.svgSecondaryText} fontSize="8.5">
                            {activeCount} PINs
                          </text>
                          <text x={cardW - 8} y="40" textAnchor="end" fill={palette.svgPrimaryText} fontSize="8" fontWeight="600">
                            Drill-down →
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                </div>

                {/* Shipping Zone Legend & Quick Filter */}
                <div className="flex flex-wrap items-center justify-between gap-3 surface-inset p-3 rounded-xl text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[10px] uppercase font-bold ink-muted">Zone Legend:</span>
                    {[
                      { code: "ZONE_A", color: palette.camel, label: "Zone A: Delhi NCR (2–3d)" },
                      { code: "ZONE_B", color: palette.sky, label: "Zone B: North/Regional (3–5d)" },
                      { code: "ZONE_C", color: palette.emerald, label: "Zone C: Metros (4–6d)" },
                      { code: "ZONE_D", color: palette.slate, label: "Zone D: Rest of India (5–7d)" },
                      { code: "ZONE_E", color: palette.rose, label: "Zone E: Remote (7–10d)" },
                    ].map((z) => {
                      const active = filterZone === z.code;
                      return (
                        <button
                          key={z.code}
                          type="button"
                          onClick={() => setFilterZone(active ? "ALL" : z.code)}
                          className={`btn-raised flex items-center gap-1.5 px-2.5 py-1 text-[11px] ${
                            active ? "btn-raised-primary" : "btn-raised-neutral"
                          }`}
                        >
                          <span className="h-2.5 w-2.5 rounded-full shrink-0 border border-theme" style={{ backgroundColor: z.color }} />
                          <span>{z.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  {filterZone !== "ALL" && (
                    <button
                      type="button"
                      onClick={() => setFilterZone("ALL")}
                      className="btn-raised btn-raised-neutral px-2.5 py-1 text-[11px]"
                    >
                      Clear Filter ✕
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* VIEW 2: ZONES & COVERAGE DONUT */}
            {visualMode === "DONUT" && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl surface-inset space-y-4">
                  <div className="flex items-center justify-between border-b border-theme pb-2">
                    <span className="text-xs font-semibold ink-primary">{pincodeDonutData.title}</span>
                    <div className="flex items-center gap-1 surface-sub p-1 rounded-lg">
                      <button
                        type="button"
                        onClick={() => {
                          setPincodeDonutView("ZONE");
                          setHoveredPincodeSlice(null);
                        }}
                        className={`btn-raised px-2.5 py-0.5 text-[10px] ${
                          pincodeDonutView === "ZONE" ? "btn-raised-primary" : "btn-raised-neutral"
                        }`}
                      >
                        Zones
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPincodeDonutView("STATUS");
                          setHoveredPincodeSlice(null);
                        }}
                        className={`btn-raised px-2.5 py-0.5 text-[10px] ${
                          pincodeDonutView === "STATUS" ? "btn-raised-primary" : "btn-raised-neutral"
                        }`}
                      >
                        Status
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
                            {pincodeDonutData.slices.map((slice) => {
                              const strokeLength = (slice.pct / 100) * c;
                              const strokeGap = c - strokeLength;
                              const currentOffset = (accumulatedPct / 100) * c;
                              accumulatedPct += slice.pct;
                              const isHovered = hoveredPincodeSlice === slice.id;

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
                                  onMouseEnter={() => setHoveredPincodeSlice(slice.id)}
                                  onMouseLeave={() => setHoveredPincodeSlice(null)}
                                  className="transition-all duration-300 cursor-pointer"
                                  style={{
                                    opacity: hoveredPincodeSlice && !isHovered ? 0.45 : 1,
                                  }}
                                >
                                  <title>{`${slice.label}: ${slice.count} (${slice.pct}%)`}</title>
                                </circle>
                              );
                            })}
                          </svg>
                        );
                      })()}

                      {/* Donut Center Hub Info */}
                      <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none select-none text-center px-4">
                        <span className="text-2xl font-mono font-bold ink-primary tracking-tight">
                          {hoveredPincodeSlice
                            ? pincodeDonutData.slices.find((s) => s.id === hoveredPincodeSlice)?.count
                            : pincodeDonutData.centerNumber}
                        </span>
                        <span className="text-[9px] uppercase font-bold ink-accent tracking-wider max-w-[85px] leading-tight mt-0.5 line-clamp-2">
                          {hoveredPincodeSlice
                            ? pincodeDonutData.slices.find((s) => s.id === hoveredPincodeSlice)?.label
                            : pincodeDonutData.centerLabel}
                        </span>
                      </div>
                    </div>

                    {/* Dynamic Legend List */}
                    <div className="flex-1 w-full space-y-1.5 max-h-48 overflow-y-auto pr-1">
                      {pincodeDonutData.slices.map((slice) => {
                        const isHovered = hoveredPincodeSlice === slice.id;
                        return (
                          <div
                            key={slice.id}
                            onMouseEnter={() => setHoveredPincodeSlice(slice.id)}
                            onMouseLeave={() => setHoveredPincodeSlice(null)}
                            className={`flex items-center justify-between p-1.5 rounded-lg text-xs cursor-pointer transition-all ${
                              isHovered ? "surface-card ink-primary" : "surface-row-hover ink-secondary"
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

                {/* Studio Delivery Protocol Summary */}
                <div className="p-4 rounded-xl surface-inset space-y-3 flex flex-col justify-between text-xs">
                  <div>
                    <h4 className="text-xs uppercase font-bold ink-accent tracking-wider mb-1">
                      Tavistra Studio Delivery Protocol (TAV-04)
                    </h4>
                    <p className="ink-secondary text-[11px]">
                      Postal coverage operates under strict statutory rules ensuring reliable courier delivery without freight damage.
                    </p>
                  </div>
                  <div className="space-y-2">
                    <div className="p-2.5 rounded-lg surface-card">
                      <strong className="ink-primary block font-medium">Strict Whitelist Policy:</strong>
                      <span className="ink-secondary text-[11px]">
                        PINs not explicitly verified in this directory default to non-serviceable on the storefront.
                      </span>
                    </div>
                    <div className="p-2.5 rounded-lg surface-card">
                      <strong className="ink-primary block font-medium">12-Slab Fee Engine:</strong>
                      <span className="ink-secondary text-[11px]">
                        All delivery fees are tax-inclusive and bind strictly to the approved 12-slab ladder.
                      </span>
                    </div>
                  </div>
                  <div className="pt-1 text-[11px] ink-muted border-t border-theme flex justify-between">
                    <span>Approved Origins: Delhi Hub</span>
                    <span>Divisor: 5,000,000 mm³</span>
                  </div>
                </div>
              </div>
            )}

            {/* VIEW 3: PROTOCOL DIRECTORY */}
            {visualMode === "PROTOCOL" && (
              <div className="p-5 rounded-xl surface-inset space-y-3 text-xs ink-secondary">
                <h4 className="text-sm font-semibold ink-primary">Full TAV-04 Delivery Governance Architecture</h4>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
                  <div className="p-3 rounded-xl surface-card space-y-1">
                    <strong className="ink-accent block font-semibold">1. Whitelist Hierarchy</strong>
                    <p className="text-[11px]">
                      Resolution evaluates from most specific to parent prefix: Exact 6-Digit PIN → 4-Digit District Hub → 2-Digit Region Prefix.
                    </p>
                  </div>
                  <div className="p-3 rounded-xl surface-card space-y-1">
                    <strong className="ink-success block font-semibold">2. Volumetric Formula</strong>
                    <p className="text-[11px]">
                      Volumetric weight (kg) = (Length × Width × Height in mm) / 5,000,000. Customer fee is calculated on max(actual, volumetric).
                    </p>
                  </div>
                  <div className="p-3 rounded-xl surface-card space-y-1">
                    <strong className="ink-info block font-semibold">3. Ex-Delhi Transit Windows</strong>
                    <p className="text-[11px]">
                      Zone A (2–3d), Zone B (3–5d), Zone C (4–6d), Zone D (5–7d), Zone E (7–10d). All shipments depart strictly from approved studio origins.
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>
          )}

          {/* Live 6-Digit Resolution Simulator */}
          <div className="p-5 rounded-2xl surface-card space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold ink-primary">Live Nested PIN Resolution Simulator</h3>
                <p className="text-xs ink-secondary">
                  Test any 6-digit Indian PIN code to trace parent prefix or exact override hierarchy, and create an override in 1 click.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  id="logistics-sim-pin"
                  name="simPin"
                  aria-label="Test 6-digit PIN code"
                  type="text"
                  maxLength={6}
                  placeholder="Enter 6-digit PIN"
                  value={simPin}
                  onChange={(e) => setSimPin(e.target.value.replace(/\D/g, ""))}
                  onKeyDown={(e) => e.key === "Enter" && handleSimulatePin()}
                  className="input-theme rounded-lg px-3 py-1.5 text-xs font-mono w-36"
                />
                <button
                  type="button"
                  onClick={handleSimulatePin}
                  disabled={simLoading}
                  className="btn-raised btn-raised-primary px-4 py-1.5 text-xs"
                >
                  {simLoading ? "Testing..." : "Simulate"}
                </button>
                {(simResult || simPin) && (
                  <button
                    type="button"
                    onClick={() => {
                      setSimResult(null);
                      setSimPin("");
                    }}
                    className="btn-raised btn-raised-neutral px-3 py-1.5 text-xs flex items-center gap-1"
                    title="Reset Simulation"
                  >
                    <span>✕</span>
                    <span>Reset</span>
                  </button>
                )}
              </div>
            </div>

            {/* Quick Test Presets */}
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-[10px] ink-muted uppercase font-bold mr-1">Quick Presets:</span>
              {[
                { pin: "110001", label: "Delhi NCR (Zone A)" },
                { pin: "141001", label: "Punjab (Zone B)" },
                { pin: "560001", label: "Bengaluru (Zone C)" },
                { pin: "682001", label: "Kochi (Zone D)" },
                { pin: "194101", label: "Leh Ladakh (Zone E)" },
              ].map((p) => (
                <button
                  key={p.pin}
                  type="button"
                  onClick={() => {
                    setSimPin(p.pin);
                    fetch(`/api/pincodes/check?pincode=${p.pin}`)
                      .then((r) => r.ok && r.json())
                      .then((d) => d && setSimResult(d));
                  }}
                  className="btn-raised btn-raised-neutral px-2.5 py-1 text-[10px] font-mono"
                >
                  ⚡ {p.pin} · {p.label}
                </button>
              ))}
            </div>

            {simResult && (
              <div className="p-4 rounded-xl surface-inset flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono font-bold text-sm ink-primary">{simResult.pincode}</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                        simResult.isServiceable ? "badge-success" : "badge-danger"
                      }`}
                    >
                      {simResult.isServiceable ? "SERVICEABLE" : "SUSPENDED / BLOCKED"}
                    </span>
                    <span className="px-2 py-0.5 rounded badge-warm text-[10px] font-mono">
                      Resolution: {simResult.resolutionType}
                      {simResult.matchedRulePrefix ? ` (Matched Rule: ${simResult.matchedRulePrefix})` : ""}
                    </span>
                  </div>
                  <p className="ink-secondary">
                    Destination: <strong className="ink-primary">{simResult.city || "Unknown"}, {simResult.state}</strong> · Assigned Zone: <strong className="ink-primary">{simResult.zoneName}</strong> ({simResult.transitDaysEstimate})
                  </p>
                  {simResult.unserviceableReason && (
                    <p className="ink-danger">Notice: {simResult.unserviceableReason}</p>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  <button
                    type="button"
                    onClick={() => {
                      setSimResult(null);
                      setSimPin("");
                    }}
                    className="btn-raised btn-raised-neutral px-3 py-1.5 text-xs flex items-center gap-1.5"
                    title="Clear simulated result"
                  >
                    <span>✕</span>
                    <span>Reset Simulation</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      openModalForPin({
                        pincodePrefix: simResult.pincode,
                        cityLabel: simResult.city || "",
                        stateName: simResult.state || "",
                        zoneCode: simResult.zoneCode || "ZONE_D",
                        isServiceable: true,
                        unserviceableReason: "",
                      })
                    }
                    className="btn-raised btn-raised-primary px-3.5 py-1.5 text-xs"
                  >
                    {simResult.resolutionType === "EXACT_6_DIGIT"
                      ? `Edit PIN ${simResult.pincode}`
                      : `+ Add & Enable ${simResult.pincode}`}
                  </button>
                  {simResult.pincode?.length === 6 && (
                    <button
                      type="button"
                      onClick={() => openRegionDetail(simResult.pincode.slice(0, 2), simResult.pincode)}
                      className="btn-raised btn-raised-slate px-3 py-1.5 text-xs"
                    >
                      Open Region {simResult.pincode.slice(0, 2)} →
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* =============================================================== */}
          {/* LEVEL 1: MAIN REGIONS DIRECTORY (2-DIGIT PREFIXES)              */}
          {/* =============================================================== */}
          {!activeRegionGroup && (
            <div className="space-y-4">
              {/* Action Toolbar & Region Search */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openModalForPin()}
                    className="btn-raised btn-raised-primary px-4 py-2 text-xs"
                  >
                    + Add PIN or Region
                  </button>
                  <button
                    type="button"
                    onClick={() => handleImportUrban884()}
                    className="btn-raised btn-raised-neutral px-4 py-2 text-xs"
                  >
                    Sync {urbanCandidateCount} Urban Hub PINs to DB
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    id="logistics-region-search"
                    name="pinSearch"
                    aria-label="Search region, state, city, or PIN"
                    type="text"
                    placeholder="Search 2-digit region, state, city, or 6-digit PIN..."
                    value={pinSearch}
                    onChange={(e) => setPinSearch(e.target.value)}
                    className="input-theme rounded-xl px-3 py-1.5 text-xs w-64"
                  />
                  <select
                    id="logistics-filter-zone"
                    name="filterZone"
                    aria-label="Filter by shipping zone"
                    value={filterZone}
                    onChange={(e) => setFilterZone(e.target.value)}
                    className="input-theme rounded-xl px-3 py-1.5 text-xs"
                  >
                    <option value="ALL">All Zones</option>
                    {zones.map((z) => (
                      <option key={z.code} value={z.code}>{z.code}</option>
                    ))}
                  </select>
                  <select
                    id="logistics-filter-status"
                    name="filterStatus"
                    aria-label="Filter by region serviceability status"
                    value={filterStatus}
                    onChange={(e) => setFilterStatus(e.target.value)}
                    className="input-theme rounded-xl px-3 py-1.5 text-xs"
                  >
                    <option value="ALL">All Regions</option>
                    <option value="ACTIVE">Active Regions</option>
                    <option value="DISABLED">Paused Regions</option>
                  </select>
                </div>
              </div>

              {/* Exact 6-Digit Quick Jump Notice when searching a 6-digit PIN on Main View */}
              {/^\d{6}$/.test(pinSearch.trim()) && (() => {
                const q = pinSearch.trim();
                const exactMatch = pincodes.find((p) => p.pincode === q);
                const p2 = q.slice(0, 2);
                const parentGroup = regionGroups.find((g) => g.prefix2 === p2);

                return (
                  <div className="p-3.5 rounded-xl surface-sub border border-theme-strong flex flex-wrap items-center justify-between gap-3 text-xs">
                    {exactMatch ? (
                      <>
                        <div>
                          <span className="ink-success font-semibold">Found PIN {q}</span> in Region{" "}
                          <strong className="ink-primary">{p2} ({parentGroup?.regionName || exactMatch.state})</strong> —{" "}
                          <span className={exactMatch.isServiceable ? "ink-success font-semibold" : "ink-danger font-semibold"}>
                            {exactMatch.isServiceable ? "Serviceable" : "Disabled"}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => openRegionDetail(p2, q)}
                          className="btn-raised btn-raised-primary px-3 py-1.5 text-xs"
                        >
                          Manage {q} in Region {p2} →
                        </button>
                      </>
                    ) : (
                      <>
                        <div>
                          <span className="ink-warning font-semibold">PIN {q} is NOT in the verified system directory</span>{" "}
                          <span className="ink-secondary">(Storefront treats unlisted PINs as Not Serviceable).</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              openModalForPin({
                                pincodePrefix: q,
                                cityLabel: "",
                                stateName: parentGroup?.stateName || "",
                                zoneCode: parentGroup?.zoneCode || "ZONE_D",
                                isServiceable: true,
                              })
                            }
                            className="btn-raised btn-raised-primary px-3 py-1.5 text-xs"
                          >
                            + Add &amp; Enable {q}
                          </button>
                          {parentGroup && (
                            <button
                              type="button"
                              onClick={() => openRegionDetail(p2)}
                              className="btn-raised btn-raised-neutral px-3 py-1.5 text-xs"
                            >
                              Open Region {p2} →
                            </button>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                );
              })()}

              {/* Main Region List (2-Digit Prefixes) */}
              <div className="rounded-2xl surface-card overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="surface-table-head border-b border-theme text-[11px] uppercase tracking-wider ink-secondary">
                    <tr>
                      <th className="py-3 px-4">2-Digit Prefix</th>
                      <th className="py-3 px-4">Main Region / State</th>
                      <th className="py-3 px-4">Zone</th>
                      <th className="py-3 px-4">Verified PINs in Region</th>
                      <th className="py-3 px-4">Region Policy</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-theme">
                    {loading ? (
                      <tr>
                        <td colSpan={6} className="py-10 text-center ink-secondary">Loading regional PIN directory...</td>
                      </tr>
                    ) : filteredRegions.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-10 text-center ink-secondary">No matching regions found.</td>
                      </tr>
                    ) : (
                      filteredRegions.map((group) => (
                        <tr
                          key={group.prefix2}
                          onClick={() => openRegionDetail(group.prefix2)}
                          className="surface-row-hover cursor-pointer transition-colors"
                        >
                          <td className="py-3.5 px-4">
                            <span className="inline-flex items-center px-2.5 py-1 rounded-lg badge-warm font-mono font-bold text-sm">
                              {group.prefix2}xxxx
                            </span>
                          </td>
                          <td className="py-3.5 px-4">
                            <div className="ink-primary font-semibold">{group.regionName}</div>
                            <div className="text-[11px] ink-secondary">{group.stateName}</div>
                          </td>
                          <td className="py-3.5 px-4">
                            <span className="px-2 py-0.5 rounded badge-neutral text-[11px] font-semibold">
                              {group.zoneCode}
                            </span>
                          </td>
                          <td className="py-3.5 px-4">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono ink-primary font-semibold">
                                {group.activeCount} active
                              </span>
                              {group.disabledCount > 0 && (
                                <span className="px-1.5 py-0.5 rounded badge-danger text-[10px]">
                                  {group.disabledCount} disabled
                                </span>
                              )}
                              {group.subPrefixes.filter((s) => !s.isServiceable).length > 0 && (
                                <span className="px-1.5 py-0.5 rounded badge-warning text-[10px]">
                                  {group.subPrefixes.filter((s) => !s.isServiceable).map((s) => s.pincode).join(", ")} blocked
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-3.5 px-4">
                            {!group.isRegionActive ? (
                              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold badge-danger">
                                Paused (Region Blocked)
                              </span>
                            ) : group.coverageMode === "ALLOW_ALL_IN_PREFIX" ? (
                              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold badge-warning">
                                Open Prefix (All {group.prefix2}xxxx)
                              </span>
                            ) : (
                              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold badge-success">
                                Strict 6-Digit Whitelist
                              </span>
                            )}
                          </td>
                          <td
                            className="py-3.5 px-4 text-right space-x-2 whitespace-nowrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() => openRegionDetail(group.prefix2)}
                              className="btn-raised btn-raised-primary px-3 py-1 text-[11px]"
                            >
                              View PINs ({group.exactPins.length}) →
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleRegionPause(group)}
                              className={`btn-raised px-2.5 py-1 text-[11px] ${
                                group.isRegionActive ? "btn-raised-danger" : "btn-raised-emerald"
                              }`}
                            >
                              {group.isRegionActive ? "Pause Region" : "Resume"}
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* =============================================================== */}
          {/* LEVEL 2: SELECTED REGION DRILL-DOWN (PIN LIST FOR PREFIX XX)    */}
          {/* =============================================================== */}
          {activeRegionGroup && (
            <div className="space-y-5">
              {/* Region Header & Controls */}
              <div className="p-5 rounded-2xl surface-card space-y-4">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setSelectedRegionPrefix(null)}
                      className="btn-raised btn-raised-neutral px-3 py-1.5 text-xs"
                    >
                      ← All Regions
                    </button>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded badge-warm font-mono font-bold text-xs">
                          {activeRegionGroup.prefix2}xxxx
                        </span>
                        <h3 className="text-sm font-semibold ink-primary">
                          {activeRegionGroup.regionName} ({activeRegionGroup.stateName})
                        </h3>
                      </div>
                      <p className="text-[11px] ink-secondary mt-0.5">
                        {activeRegionGroup.activeCount} serviceable PINs · {activeRegionGroup.disabledCount} disabled PINs
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        openModalForPin({
                          pincodePrefix: activeRegionGroup.prefix2,
                          cityLabel: "",
                          stateName: activeRegionGroup.stateName,
                          zoneCode: activeRegionGroup.zoneCode,
                          isServiceable: true,
                        })
                      }
                      className="btn-raised btn-raised-primary px-3.5 py-1.5 text-xs"
                    >
                      + Add PIN to Region {activeRegionGroup.prefix2}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleRegionPause(activeRegionGroup)}
                      className={`btn-raised px-3 py-1.5 text-xs ${
                        activeRegionGroup.isRegionActive ? "btn-raised-danger" : "btn-raised-emerald"
                      }`}
                    >
                      {activeRegionGroup.isRegionActive ? "Pause Entire Region" : "Resume Region"}
                    </button>
                  </div>
                </div>

                {/* Region Commercial Zone & Coverage Mode Controls */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-3 border-t border-theme text-xs">
                  <div className="flex items-center justify-between gap-3 surface-inset px-3.5 py-2.5 rounded-xl">
                    <label htmlFor="region-default-zone" className="ink-secondary font-medium">Default Region Zone:</label>
                    <select
                      id="region-default-zone"
                      name="regionDefaultZone"
                      value={activeRegionGroup.zoneCode}
                      onChange={(e) => handleUpdateRegionPolicy(activeRegionGroup, { zoneCode: e.target.value })}
                      className="input-theme rounded-lg px-2.5 py-1 text-xs font-semibold"
                    >
                      {zones.map((z) => (
                        <option key={z.code} value={z.code}>{z.name}</option>
                      ))}
                    </select>
                  </div>
                  <div className="flex items-center justify-between gap-3 surface-inset px-3.5 py-2.5 rounded-xl">
                    <label htmlFor="region-coverage-policy" className="ink-secondary font-medium">Unlisted PIN Policy:</label>
                    <select
                      id="region-coverage-policy"
                      name="regionCoveragePolicy"
                      value={activeRegionGroup.coverageMode}
                      onChange={(e) =>
                        handleUpdateRegionPolicy(activeRegionGroup, {
                          coverageMode: e.target.value as "STRICT_WHITELIST" | "ALLOW_ALL_IN_PREFIX",
                        })
                      }
                      className="input-theme rounded-lg px-2.5 py-1 text-xs font-semibold"
                    >
                      <option value="STRICT_WHITELIST">Strict 6-Digit Whitelist Only (Recommended)</option>
                      <option value="ALLOW_ALL_IN_PREFIX">Allow All {activeRegionGroup.prefix2}xxxx PINs</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Sub-Prefix Exceptions inside this Region (3-digit / 4-digit, e.g. 194 Leh) */}
              {activeRegionGroup.subPrefixes.length > 0 && (
                <div className="p-4 rounded-2xl surface-sub border border-theme space-y-2">
                  <h4 className="text-[11px] uppercase tracking-wider font-semibold ink-accent">
                    Sub-Prefix Exceptions inside {activeRegionGroup.prefix2}xxxx (3–4 Digit Hubs)
                  </h4>
                  <div className="flex flex-wrap gap-2">
                    {activeRegionGroup.subPrefixes.map((sp) => (
                      <div
                        key={sp.id}
                        className="flex items-center gap-2 px-3 py-1.5 rounded-xl surface-card text-xs"
                      >
                        <span className="font-mono font-bold ink-primary">{sp.pincode}*</span>
                        <span className="ink-secondary">{sp.city}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                            sp.isServiceable ? "badge-success" : "badge-danger"
                          }`}
                        >
                          {sp.isServiceable ? "Active" : "Blocked"}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleTogglePin(sp)}
                          className="btn-raised btn-raised-neutral px-2 py-0.5 text-[10px] ml-1"
                        >
                          {sp.isServiceable ? "Block" : "Unblock"}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteRule(sp)}
                          className="btn-raised btn-raised-danger px-2 py-0.5 text-[10px]"
                          title="Delete sub-prefix rule"
                          aria-label={`Delete sub-prefix ${sp.pincode}`}
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Scoped Search & Status Filter */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <input
                  id="logistics-child-pin-search"
                  name="regionChildSearch"
                  aria-label={`Search PIN or locality in Region ${activeRegionGroup.prefix2}`}
                  type="text"
                  placeholder={`Search 6-digit PIN or locality in ${activeRegionGroup.prefix2}xxxx...`}
                  value={regionChildSearch}
                  onChange={(e) => setRegionChildSearch(e.target.value)}
                  className="input-theme rounded-xl px-3.5 py-2 text-xs w-full sm:w-80"
                />
                <div className="flex items-center gap-2">
                  <select
                    id="logistics-child-pin-status"
                    name="regionChildStatus"
                    aria-label="Filter region PINs by serviceability"
                    value={regionChildStatus}
                    onChange={(e) => setRegionChildStatus(e.target.value)}
                    className="input-theme rounded-xl px-3 py-2 text-xs"
                  >
                    <option value="ALL">All Status ({activeRegionGroup.exactPins.length})</option>
                    <option value="ACTIVE">Serviceable ({activeRegionGroup.activeCount})</option>
                    <option value="DISABLED">Disabled ({activeRegionGroup.disabledCount})</option>
                  </select>
                </div>
              </div>

              {/* Scoped 6-Digit PIN Table */}
              <div className="rounded-2xl surface-card overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="surface-table-head border-b border-theme text-[11px] uppercase tracking-wider ink-secondary">
                    <tr>
                      <th className="py-3 px-4">6-Digit PIN</th>
                      <th className="py-3 px-4">City / Locality</th>
                      <th className="py-3 px-4">Zone</th>
                      <th className="py-3 px-4">Source</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-theme">
                    {pagedRegionPins.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-10 text-center space-y-3">
                          <div className="ink-secondary">
                            No 6-digit PINs match{" "}
                            {regionChildSearch ? `"${regionChildSearch}"` : `Region ${activeRegionGroup.prefix2}`}.
                          </div>
                          {/^\d{6}$/.test(regionChildSearch.trim()) && (
                            <button
                              type="button"
                              onClick={() =>
                                openModalForPin({
                                  pincodePrefix: regionChildSearch.trim(),
                                  cityLabel: "",
                                  stateName: activeRegionGroup.stateName,
                                  zoneCode: activeRegionGroup.zoneCode,
                                  isServiceable: true,
                                })
                              }
                              className="btn-raised btn-raised-primary px-4 py-2 text-xs"
                            >
                              + Add &amp; Enable PIN {regionChildSearch.trim()} in Region {activeRegionGroup.prefix2}
                            </button>
                          )}
                        </td>
                      </tr>
                    ) : (
                      pagedRegionPins.map((pin) => (
                        <tr key={pin.id} className="surface-row-hover transition-colors">
                          <td className="py-3 px-4 font-mono font-bold ink-primary text-sm">{pin.pincode}</td>
                          <td className="py-3 px-4 ink-primary">
                            <div>{pin.city}</div>
                            {pin.locality && <div className="text-[10px] ink-secondary">{pin.locality}</div>}
                            {!pin.isServiceable && pin.unserviceableReason && (
                              <div className="text-[10px] ink-danger truncate max-w-xs">{pin.unserviceableReason}</div>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <select
                              id={`pin-zone-${pin.id}`}
                              name={`pinZone-${pin.pincode}`}
                              aria-label={`Shipping zone for ${pin.pincode}`}
                              value={pin.zoneCode}
                              onChange={(e) => handleChangePinZone(pin, e.target.value)}
                              className="input-theme rounded-lg px-2 py-1 text-[11px] font-semibold"
                            >
                              {zones.map((z) => (
                                <option key={z.code} value={z.code}>{z.code}</option>
                              ))}
                            </select>
                          </td>
                          <td className="py-3 px-4">
                            <span className="px-2 py-0.5 rounded badge-neutral text-[10px] font-mono">
                              {pin.source || "URBAN_884"}
                            </span>
                          </td>
                          <td className="py-3 px-4">
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold ${
                                pin.isServiceable ? "badge-success" : "badge-danger"
                              }`}
                            >
                              {pin.isServiceable ? "Serviceable" : "Disabled"}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => handleTogglePin(pin)}
                              className={`btn-raised px-2.5 py-1 text-[11px] ${
                                pin.isServiceable ? "btn-raised-danger" : "btn-raised-emerald"
                              }`}
                            >
                              {pin.isServiceable ? "Disable" : "Enable"}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                openModalForPin({
                                  pincodePrefix: pin.pincode,
                                  cityLabel: pin.city,
                                  stateName: pin.state,
                                  zoneCode: pin.zoneCode,
                                  isServiceable: pin.isServiceable,
                                  unserviceableReason: pin.unserviceableReason || "",
                                })
                              }
                              className="btn-raised btn-raised-neutral px-2.5 py-1 text-[11px]"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteRule(pin)}
                              className="btn-raised btn-raised-danger px-2 py-1 text-[11px]"
                              title="Remove PIN from directory"
                              aria-label={`Delete PIN ${pin.pincode}`}
                            >
                              ✕
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>

                {/* Pagination Footer */}
                {totalPages > 1 && (
                  <div className="flex items-center justify-between px-4 py-3 surface-sub border-t border-theme text-xs ink-secondary">
                    <span>
                      Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, filteredRegionExactPins.length)} of {filteredRegionExactPins.length} PINs in Region {activeRegionGroup.prefix2}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={page === 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        className="btn-raised btn-raised-neutral px-3 py-1 text-xs disabled:opacity-40"
                      >
                        Prev
                      </button>
                      <span className="font-mono ink-primary font-semibold">
                        {page} / {totalPages}
                      </span>
                      <button
                        type="button"
                        disabled={page === totalPages}
                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                        className="btn-raised btn-raised-neutral px-3 py-1 text-xs disabled:opacity-40"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-TAB 2: 12-SLAB LADDER, ZONES & WEIGHT MATRIX                  */}
      {/* ================================================================= */}
      {subTab === "SLABS_ZONES" && (
        <div className="space-y-6">
          {/* Card 1: 12 Approved Slabs Editor (2x6 on 1280px so 4-5 digit INR amounts never truncate) */}
          <div className="p-6 rounded-2xl surface-card space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-theme pb-3">
              <div>
                <h3 className="text-sm font-semibold ink-primary">Approved 12 Delivery Fee Slabs (DB-Backed)</h3>
                <p className="text-xs ink-secondary">
                  Tax-inclusive customer-payable fee ladder (INR). All rate matrix cells and product zone slabs select exclusively from these 12 slabs.
                </p>
              </div>
              <button
                type="button"
                onClick={handleSaveSlabs}
                className="btn-raised btn-raised-primary px-4 py-2 text-xs shrink-0"
              >
                Save 12-Slab Ladder
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
              {editingSlabs.map((val, idx) => (
                <div key={idx} className="space-y-1">
                  <label htmlFor={`fee-slab-${idx + 1}`} className="text-[10px] ink-secondary font-mono font-semibold block">
                    Slab {idx + 1}
                  </label>
                  <div className="relative">
                    <span className="absolute left-2.5 top-1.5 text-xs ink-muted pointer-events-none">₹</span>
                    <input
                      id={`fee-slab-${idx + 1}`}
                      name={`feeSlab${idx + 1}`}
                      type="number"
                      min={0}
                      value={val}
                      onChange={(e) => {
                        const next = [...editingSlabs];
                        next[idx] = e.target.value;
                        setEditingSlabs(next);
                      }}
                      className="input-theme w-full rounded-lg pl-6 pr-2 py-1.5 text-xs font-mono"
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Card 2: Weight/Volumetric Tier x Distance Zone Matrix */}
          <div className="p-6 rounded-2xl surface-card space-y-4">
            <div>
              <h3 className="text-sm font-semibold ink-primary">Weight &amp; Volumetric Bracket × Distance Zone Matrix</h3>
              <p className="text-xs ink-secondary">
                Adjusting any cell updates delivery pricing across all matching products immediately—no need to edit individual product files.
              </p>
            </div>

            <div className="overflow-x-auto rounded-xl border border-theme">
              <table className="w-full text-left text-xs">
                <thead className="surface-table-head border-b border-theme text-[11px] uppercase tracking-wider ink-secondary">
                  <tr>
                    <th className="py-3 px-4">Weight Bracket &amp; Transit Tier</th>
                    {zones.map((z) => (
                      <th key={z.code} className="py-3 px-3 text-center">
                        <div className="ink-primary font-bold">{z.code}</div>
                        <div className="text-[10px] font-normal normal-case ink-secondary">
                          {z.estimatedDaysMin}–{z.estimatedDaysMax} days
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-theme">
                  {matrixTiers.map((tier) => (
                    <tr key={tier.tierCode} className="surface-row-hover">
                      <td className="py-3.5 px-4">
                        <div className="font-semibold ink-primary">{tier.tierLabel}</div>
                        <div className="text-[10px] ink-secondary">
                          {tier.tierCode === "MINI" || /mini/i.test(tier.tierLabel)
                            ? "Compact Parcel · Priority Insured Air"
                            : tier.tierCode === "SMALL" || tier.tierCode === "MEDIUM" || /small|medium/i.test(tier.tierLabel)
                            ? "Standard Edition · Fragile Surface Crate"
                            : tier.tierCode === "LARGE" || /large/i.test(tier.tierLabel)
                            ? "Architectural Piece · Reinforced Timber Crate"
                            : "Heavy Architectural · Palletized Freight"}
                        </div>
                      </td>
                      {zones.map((z) => (
                        <td key={z.code} className="py-3 px-2 text-center">
                          <select
                            id={`matrix-${tier.tierCode}-${z.code}`}
                            name={`matrix-${tier.tierCode}-${z.code}`}
                            aria-label={`Fee slab for ${tier.tierLabel} in ${z.code}`}
                            value={tier.byZone[z.code] ?? 500}
                            onChange={(e) => handleUpdateMatrixCell(tier.tierCode, z.code, Number(e.target.value))}
                            className="input-theme rounded-lg px-2.5 py-1.5 text-xs font-mono font-semibold"
                          >
                            {feeSlabs.map((slab) => (
                              <option key={slab} value={slab}>
                                {slab === 0 ? "₹0 (Free)" : `₹${slab.toLocaleString("en-IN")}`}
                              </option>
                            ))}
                          </select>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Card 3: Distance Zone Configuration (Transit Windows) */}
          <div className="p-6 rounded-2xl surface-card space-y-4">
            <div>
              <h3 className="text-sm font-semibold ink-primary">5 Commercial Distance Zones (Ex-Delhi NCR Hub)</h3>
              <p className="text-xs ink-secondary">Configure zone descriptions and estimated transit days shown to customers.</p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {zones.map((z) => (
                <div key={z.code} className="p-4 rounded-xl surface-inset space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-bold ink-accent">{z.code}</span>
                    <button
                      type="button"
                      onClick={() => setEditingZone(z)}
                      className="btn-raised btn-raised-neutral text-[11px] px-2.5 py-1"
                    >
                      Edit Zone
                    </button>
                  </div>
                  <div className="font-semibold ink-primary">{z.name}</div>
                  <p className="text-[11px] ink-secondary">{z.description}</p>
                  <div className="text-[11px] ink-success font-mono font-semibold">
                    Transit: {z.estimatedDaysMin}–{z.estimatedDaysMax} business days
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-TAB 3: PRODUCT-SPECIFIC OVERRIDES & FEE PREVIEWER             */}
      {/* ================================================================= */}
      {subTab === "PRODUCT_OVERRIDES" && (
        <div className="space-y-6">
          {/* Live Shipping Fee Previewer */}
          <div className="p-5 rounded-2xl surface-card space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold ink-primary">Authoritative Delivery Fee Previewer</h3>
                <p className="text-xs ink-secondary">
                  Test what a customer sees for any product + PIN combination under live DB slabs, overrides, and Zone eligibility rules.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  id="logistics-calc-product"
                  name="calcProductId"
                  aria-label="Select product for fee preview"
                  value={calcProductId}
                  onChange={(e) => setCalcProductId(e.target.value)}
                  className="input-theme rounded-lg px-3 py-1.5 text-xs"
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title} ({(p.weightGrams / 1000).toFixed(2)} kg)
                    </option>
                  ))}
                </select>
                <input
                  id="logistics-calc-pin"
                  name="calcPin"
                  aria-label="Destination 6-digit PIN code"
                  type="text"
                  maxLength={6}
                  value={calcPin}
                  onChange={(e) => setCalcPin(e.target.value.replace(/\D/g, ""))}
                  placeholder="PIN (e.g. 560001)"
                  className="input-theme rounded-lg px-3 py-1.5 text-xs font-mono w-32"
                />
                <button
                  type="button"
                  onClick={handleCalculatePreview}
                  className="btn-raised btn-raised-primary px-4 py-1.5 text-xs"
                >
                  Calculate
                </button>
              </div>
            </div>

            {calcResult && (
              <div className="p-4 rounded-xl surface-inset grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
                <div>
                  <span className="text-[10px] uppercase ink-secondary block">Destination</span>
                  <span className="font-semibold ink-primary">
                    {calcResult.pincodeResult.city}, {calcResult.pincodeResult.state}
                  </span>
                  <span className="text-[10px] ink-accent block font-semibold">{calcResult.pincodeResult.zoneCode}</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase ink-secondary block">Billable Weight</span>
                  <span className="font-semibold ink-primary font-mono">
                    {calcResult.billableWeightKg} kg
                  </span>
                  <span className="text-[10px] ink-secondary block">
                    (Actual: {calcResult.actualWeightKg} kg / Vol: {calcResult.volumetricWeightKg} kg)
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase ink-secondary block">Rule Source</span>
                  <span className="font-semibold ink-warning">{calcResult.ruleSource}</span>
                  <span className="text-[10px] ink-secondary block">{calcResult.carrierName}</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase ink-secondary block">Customer Fee (Tax Incl.)</span>
                  <span className="font-bold text-lg ink-success font-mono">
                    ₹{calcResult.totalDeliveryFeeRupees.toLocaleString("en-IN")}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Product-by-Zone Custom Fee Slab Overrides Table */}
          <div className="rounded-2xl surface-card overflow-hidden">
            <div className="px-5 py-3.5 border-b border-theme surface-sub">
              <h3 className="text-sm font-semibold ink-primary">Custom Zone Fee Slabs (Edition × Shipping Zone)</h3>
              <p className="text-[11px] ink-secondary mt-0.5">
                Override default weight/volumetric pricing per destination zone. To restrict which zones may order a piece at checkout, configure Zone Governance in Catalogue → Review Specs.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="surface-table-head border-b border-theme text-[11px] uppercase tracking-wider ink-secondary">
                  <tr>
                    <th className="py-3 px-4">Product (from .md)</th>
                    <th className="py-3 px-3">Specs</th>
                    {zones.map((z) => (
                      <th key={z.code} className="py-3 px-3 text-center">{z.code}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-theme">
                  {products.map((prod) => (
                    <tr key={prod.id} className="surface-row-hover">
                      <td className="py-3.5 px-4">
                        <div className="font-semibold ink-primary">{prod.title}</div>
                        <div className="text-[10px] font-mono ink-secondary">{prod.sku}</div>
                      </td>
                      <td className="py-3.5 px-3 text-[11px] font-mono ink-secondary">
                        {(prod.weightGrams / 1000).toFixed(2)} kg
                      </td>
                      {zones.map((z) => {
                        const ov = productOverrides.find(
                          (o) => o.productId === prod.id && o.shippingZoneCode === z.code
                        );
                        return (
                          <td key={z.code} className="py-3 px-2 text-center">
                            <select
                              id={`override-${prod.id}-${z.code}`}
                              name={`override-${prod.id}-${z.code}`}
                              aria-label={`Custom delivery fee slab for ${prod.title} in ${z.code}`}
                              value={ov ? String(ov.feeSlabRupees) : "AUTO"}
                              onChange={(e) => handleSetProductOverride(prod.id, z.code, e.target.value)}
                              className={`input-theme rounded-lg px-2 py-1 text-xs font-mono ${
                                ov ? "badge-warm font-bold" : ""
                              }`}
                            >
                              <option value="AUTO">Auto (Matrix)</option>
                              {feeSlabs.map((slab) => (
                                <option key={slab} value={String(slab)}>
                                  ₹{slab.toLocaleString("en-IN")}
                                </option>
                              ))}
                            </select>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL: ADD / EDIT HIERARCHICAL PIN RULE                           */}
      {/* ================================================================= */}
      {showRuleModal && (
        <ModalFrame
          title="Configure PIN or Prefix Rule"
          subtitle="Hierarchical 2/3/4/6-digit postal rule stored in PostgreSQL"
          maxWidthClass="max-w-md"
          onClose={() => setShowRuleModal(false)}
          footer={
            <>
              <button
                type="button"
                onClick={() => setShowRuleModal(false)}
                className="btn-raised btn-raised-neutral px-4 py-2 text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                form="logistics-pin-rule-form"
                className="btn-raised btn-raised-primary px-4 py-2 text-xs"
              >
                Save PIN Rule
              </button>
            </>
          }
        >
          <form id="logistics-pin-rule-form" onSubmit={handleSavePinRule} className="space-y-3 text-xs">
            <div>
              <label htmlFor="pin-rule-prefix" className="ink-secondary font-medium block mb-1">
                PIN Code or Region Prefix (2, 3, 4, or 6 digits)
              </label>
              <input
                id="pin-rule-prefix"
                name="pincodePrefix"
                type="text"
                required
                maxLength={6}
                value={ruleForm.pincodePrefix}
                onChange={(e) => setRuleForm((p) => ({ ...p, pincodePrefix: e.target.value.replace(/\D/g, "") }))}
                placeholder="e.g. 11 (Delhi), 110 (Core), or 110043 (Exact)"
                className="input-theme w-full rounded-xl px-3 py-2 font-mono"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="pin-rule-city" className="ink-secondary font-medium block mb-1">City / Hub Label</label>
                <input
                  id="pin-rule-city"
                  name="cityLabel"
                  type="text"
                  required
                  value={ruleForm.cityLabel}
                  onChange={(e) => setRuleForm((p) => ({ ...p, cityLabel: e.target.value }))}
                  placeholder="e.g. South Delhi"
                  className="input-theme w-full rounded-xl px-3 py-2"
                />
              </div>
              <div>
                <label htmlFor="pin-rule-state" className="ink-secondary font-medium block mb-1">State / UT</label>
                <input
                  id="pin-rule-state"
                  name="stateName"
                  type="text"
                  required
                  value={ruleForm.stateName}
                  onChange={(e) => setRuleForm((p) => ({ ...p, stateName: e.target.value }))}
                  placeholder="e.g. Delhi"
                  className="input-theme w-full rounded-xl px-3 py-2"
                />
              </div>
            </div>

            <div>
              <label htmlFor="pin-rule-zone" className="ink-secondary font-medium block mb-1">Assigned Commercial Zone</label>
              <select
                id="pin-rule-zone"
                name="zoneCode"
                value={ruleForm.zoneCode}
                onChange={(e) => setRuleForm((p) => ({ ...p, zoneCode: e.target.value }))}
                className="input-theme w-full rounded-xl px-3 py-2"
              >
                {zones.map((z) => (
                  <option key={z.code} value={z.code}>{z.name}</option>
                ))}
              </select>
            </div>

            <div className="flex items-center justify-between pt-1">
              <span className="ink-primary font-medium">Serviceability Status</span>
              <label htmlFor="pin-rule-serviceable" className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  id="pin-rule-serviceable"
                  name="isServiceable"
                  type="checkbox"
                  checked={ruleForm.isServiceable}
                  onChange={(e) => setRuleForm((p) => ({ ...p, isServiceable: e.target.checked }))}
                  className="h-4 w-4 rounded border-theme"
                />
                <span className={ruleForm.isServiceable ? "ink-success font-semibold" : "ink-danger font-semibold"}>
                  {ruleForm.isServiceable ? "Serviceable (Active)" : "Suspended (Blocked)"}
                </span>
              </label>
            </div>

            {!ruleForm.isServiceable && (
              <div>
                <label htmlFor="pin-rule-notice" className="ink-secondary font-medium block mb-1">Custom Notice to Customer</label>
                <input
                  id="pin-rule-notice"
                  name="unserviceableReason"
                  type="text"
                  value={ruleForm.unserviceableReason}
                  onChange={(e) => setRuleForm((p) => ({ ...p, unserviceableReason: e.target.value }))}
                  placeholder="e.g. Fragile pallet route temporarily paused."
                  className="input-theme w-full rounded-xl px-3 py-2"
                />
              </div>
            )}
          </form>
        </ModalFrame>
      )}

      {/* ================================================================= */}
      {/* MODAL: EDIT SHIPPING ZONE                                         */}
      {/* ================================================================= */}
      {editingZone && (
        <ModalFrame
          title={`Edit Shipping Zone: ${editingZone.code}`}
          maxWidthClass="max-w-md"
          onClose={() => setEditingZone(null)}
          footer={
            <>
              <button
                type="button"
                onClick={() => setEditingZone(null)}
                className="btn-raised btn-raised-neutral px-4 py-2 text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                form="logistics-zone-edit-form"
                className="btn-raised btn-raised-primary px-4 py-2 text-xs"
              >
                Save Zone
              </button>
            </>
          }
        >
          <form id="logistics-zone-edit-form" onSubmit={handleSaveZone} className="space-y-3 text-xs">
            <div>
              <label htmlFor="edit-zone-name" className="ink-secondary font-medium block mb-1">Zone Display Name</label>
              <input
                id="edit-zone-name"
                name="zoneName"
                type="text"
                required
                value={editingZone.name}
                onChange={(e) => setEditingZone({ ...editingZone, name: e.target.value })}
                className="input-theme w-full rounded-xl px-3 py-2"
              />
            </div>
            <div>
              <label htmlFor="edit-zone-desc" className="ink-secondary font-medium block mb-1">Coverage Description</label>
              <textarea
                id="edit-zone-desc"
                name="zoneDescription"
                rows={2}
                required
                value={editingZone.description}
                onChange={(e) => setEditingZone({ ...editingZone, description: e.target.value })}
                className="input-theme w-full rounded-xl px-3 py-2"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="edit-zone-min" className="ink-secondary font-medium block mb-1">Min Transit Days</label>
                <input
                  id="edit-zone-min"
                  name="estimatedDaysMin"
                  type="number"
                  min={1}
                  value={editingZone.estimatedDaysMin}
                  onChange={(e) => setEditingZone({ ...editingZone, estimatedDaysMin: Number(e.target.value) })}
                  className="input-theme w-full rounded-xl px-3 py-2 font-mono"
                />
              </div>
              <div>
                <label htmlFor="edit-zone-max" className="ink-secondary font-medium block mb-1">Max Transit Days</label>
                <input
                  id="edit-zone-max"
                  name="estimatedDaysMax"
                  type="number"
                  min={1}
                  value={editingZone.estimatedDaysMax}
                  onChange={(e) => setEditingZone({ ...editingZone, estimatedDaysMax: Number(e.target.value) })}
                  className="input-theme w-full rounded-xl px-3 py-2 font-mono"
                />
              </div>
            </div>
          </form>
        </ModalFrame>
      )}
    </div>
  );
}

