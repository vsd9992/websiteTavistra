import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@tavistra/db";

function formatAuditDetails(action: string, entityType: string, entityId: string, payloadJson: string | null): {
  staffName: string;
  details: string;
} {
  let staffName = "System / Storefront";
  let details = `${action} on ${entityType} (${entityId})`;

  if (payloadJson) {
    try {
      const parsed = JSON.parse(payloadJson) as Record<string, unknown>;
      if (typeof parsed.staff === "string" && parsed.staff.trim()) {
        staffName = parsed.staff.trim();
      } else if (typeof parsed.staffName === "string" && parsed.staffName.trim()) {
        staffName = parsed.staffName.trim();
      }
      if (typeof parsed.details === "string" && parsed.details.trim()) {
        details = parsed.details.trim();
      } else {
        const parts: string[] = [];
        for (const [k, v] of Object.entries(parsed)) {
          if (k === "staff" || k === "staffName" || v === undefined || v === null) continue;
          const valStr = typeof v === "object" ? JSON.stringify(v) : String(v);
          parts.push(`${k}: ${valStr}`);
        }
        if (parts.length > 0) {
          details = parts.join(" · ");
        }
      }
    } catch {
      details = payloadJson.slice(0, 240);
    }
  }

  return { staffName, details };
}

export async function GET() {
  try {
    const logs = await prisma.auditLog.findMany({
      include: {
        user: { select: { name: true, email: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 500,
    });

    const auditLogs = logs.map((l) => {
      const { staffName, details } = formatAuditDetails(
        l.action,
        l.entityType,
        l.entityId,
        l.payloadJson
      );
      return {
        id: l.id,
        staffName: l.user?.name || staffName,
        action: l.action,
        entityType: l.entityType,
        entityId: l.entityId,
        timestamp:
          l.createdAt.toLocaleDateString("en-IN", {
            day: "numeric",
            month: "short",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          }) + " IST",
        details,
      };
    });

    return NextResponse.json({ auditLogs });
  } catch (error) {
    console.error("GET /api/admin/audit error:", error);
    return NextResponse.json({ error: "Failed to load audit registry" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { action, entityType, entityId, details, staffName } = body;
    if (!action || !entityType || !entityId) {
      return NextResponse.json({ error: "action, entityType, and entityId are required" }, { status: 400 });
    }

    const created = await prisma.auditLog.create({
      data: {
        action: String(action).trim(),
        entityType: String(entityType).trim(),
        entityId: String(entityId).trim(),
        payloadJson: JSON.stringify({
          staff: typeof staffName === "string" && staffName.trim() ? staffName.trim() : "Admin Staff",
          details: typeof details === "string" ? details : "",
        }),
      },
    });

    const formatted = formatAuditDetails(
      created.action,
      created.entityType,
      created.entityId,
      created.payloadJson
    );

    return NextResponse.json({
      success: true,
      auditLog: {
        id: created.id,
        staffName: formatted.staffName,
        action: created.action,
        entityType: created.entityType,
        entityId: created.entityId,
        timestamp:
          created.createdAt.toLocaleDateString("en-IN", {
            day: "numeric",
            month: "short",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          }) + " IST",
        details: formatted.details,
      },
    });
  } catch (error) {
    console.error("POST /api/admin/audit error:", error);
    return NextResponse.json({ error: "Failed to record audit entry" }, { status: 500 });
  }
}
