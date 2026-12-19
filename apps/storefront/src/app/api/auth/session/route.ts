import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@tavistra/db";
import { getAuthenticatedUser, serializeCustomerProfile } from "@/lib/auth";

/**
 * Silent session check for client hydration.
 * Returns HTTP 200 for both authenticated and unauthenticated visitors
 * so guest storefront loads do not emit 401 console errors.
 * Protected endpoints (e.g. GET /api/account) still strictly return 401.
 */
export async function GET(req: NextRequest) {
  try {
    const authUser = await getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ authenticated: false, user: null });
    }

    const addresses = await prisma.customerAddress.findMany({
      where: { userId: authUser.id },
      orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
    });

    return NextResponse.json({
      authenticated: true,
      user: serializeCustomerProfile(authUser, addresses),
    });
  } catch (error) {
    if ((error as { digest?: string })?.digest === "NEXT_PRERENDER_INTERRUPTED") {
      throw error;
    }
    console.error("GET /api/auth/session error:", error);
    return NextResponse.json({ authenticated: false, user: null });
  }
}
