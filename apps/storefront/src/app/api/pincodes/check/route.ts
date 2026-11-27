import { NextRequest, NextResponse } from "next/server";
import { lookupPincode } from "@tavistra/shared";
import { checkProductDeliveryZoneEligibility, resolvePincodeHierarchy } from "@/lib/logisticsEngine";

export async function GET(request: NextRequest) {
  try {
    const pin = request.nextUrl.searchParams.get("pincode")?.replace(/\s+/g, "");
    const productId = request.nextUrl.searchParams.get("productId")?.trim();

    if (!pin || !/^\d{6}$/.test(pin)) {
      return NextResponse.json({ error: "A valid 6-digit PIN code is required" }, { status: 400 });
    }

    const resolved = await resolvePincodeHierarchy(pin);
    if (resolved.isServiceable && productId) {
      const eligibility = await checkProductDeliveryZoneEligibility([productId], resolved.zoneCode);
      if (!eligibility.allowed) {
        return NextResponse.json({
          ...resolved,
          isServiceable: false,
          resolutionType: "PRODUCT_ZONE_RESTRICTED",
          unserviceableReason: `This edition cannot be dispatched to ${resolved.zoneName} (${resolved.zoneCode}) due to fragile/crating zone restrictions.`,
        });
      }
    }

    return NextResponse.json(resolved);
  } catch (error) {
    if ((error as { digest?: string })?.digest === "NEXT_PRERENDER_INTERRUPTED") {
      throw error;
    }
    console.error("GET /api/pincodes/check error:", error);
    const pin = request.nextUrl.searchParams.get("pincode") || "";
    const baseLookup = lookupPincode(pin);
    return NextResponse.json(baseLookup);
  }
}
