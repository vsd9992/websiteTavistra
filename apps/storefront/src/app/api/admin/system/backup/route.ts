import { NextRequest, NextResponse } from "next/server";
import { createHash } from "crypto";
import { prisma } from "@tavistra/db";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const staffName =
      typeof body?.staffName === "string" && body.staffName.trim()
        ? body.staffName.trim()
        : "Super Admin";

    const [
      orders,
      users,
      products,
      inventory,
      tickets,
      inquiries,
      quotes,
      pincodes,
      settings,
      auditLogs,
    ] = await Promise.all([
      prisma.order.findMany({ include: { items: true, payments: true, shippingAddress: true } }),
      prisma.user.findMany({
        select: {
          id: true,
          email: true,
          name: true,
          phone: true,
          gstin: true,
          practiceOrStudio: true,
          role: true,
          createdAt: true,
        },
      }),
      prisma.product.findMany({ include: { variants: true, category: true } }),
      prisma.inventoryLedger.findMany(),
      prisma.supportTicket.findMany({ include: { messages: true } }),
      prisma.bulkInquiry.findMany(),
      prisma.quoteProposal.findMany({ include: { versions: true } }),
      prisma.pincodeRange.findMany(),
      prisma.systemSetting.findMany(),
      prisma.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 500 }),
    ]);

    const generatedAt = new Date().toISOString();
    const snapshot = {
      schemaVersion: "postgresql-prisma-v6",
      generatedAt,
      generatedBy: staffName,
      counts: {
        orders: orders.length,
        users: users.length,
        products: products.length,
        inventory: inventory.length,
        tickets: tickets.length,
        inquiries: inquiries.length,
        quotes: quotes.length,
        pincodes: pincodes.length,
        settings: settings.length,
        auditLogs: auditLogs.length,
      },
      data: {
        orders,
        users,
        products,
        inventory,
        tickets,
        inquiries,
        quotes,
        pincodes,
        settings,
        auditLogs,
      },
    };

    const jsonString = JSON.stringify(snapshot, null, 2);
    const sha256 = createHash("sha256").update(jsonString).digest("hex");
    const filename = `tavistra_pg_backup_${generatedAt.replace(/[:.]/g, "-")}.json`;

    await prisma.auditLog.create({
      data: {
        action: "DATABASE_BACKUP_GENERATED",
        entityType: "SystemSettings",
        entityId: filename,
        payloadJson: JSON.stringify({
          staff: staffName,
          sha256,
          counts: snapshot.counts,
        }),
      },
    });

    return NextResponse.json({
      success: true,
      filename,
      sha256,
      generatedAt,
      counts: snapshot.counts,
      byteSize: Buffer.byteLength(jsonString, "utf8"),
      snapshotJson: jsonString,
    });
  } catch (error) {
    console.error("POST /api/admin/system/backup error:", error);
    return NextResponse.json(
      { error: "Database snapshot export failed" },
      { status: 500 }
    );
  }
}
