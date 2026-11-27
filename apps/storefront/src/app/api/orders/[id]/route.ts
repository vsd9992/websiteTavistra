import { NextRequest, NextResponse } from "next/server";
import {
  prisma,
  OrderStatus,
  PaymentStatus,
  PaymentType,
  PurchaseMode,
  StockMovementType,
} from "@tavistra/db";
import { getAuthenticatedUser } from "@/lib/auth";
import { sendQcPhotosReadyEmail, sendOrderCancelledRefundEmail } from "@/lib/email";
import {
  computeGraceWindow,
  deriveOrderStatusPresentation,
  safeParseQcImages,
} from "@/lib/orderStatus";

function matchesOrderContact(
  order: { customerEmail: string; customerPhone: string },
  contact: string | null
): boolean {
  if (!contact || !contact.trim()) return false;
  const cleanContact = contact.trim().toLowerCase().replace(/[\s\-()]/g, "");
  const emailMatches = order.customerEmail.toLowerCase() === cleanContact;
  const cleanPhone = order.customerPhone.replace(/[\s\-()]/g, "");
  const phoneMatches =
    cleanContact.length >= 6 &&
    (cleanPhone.includes(cleanContact) || cleanContact.includes(cleanPhone));
  return emailMatches || phoneMatches;
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const { searchParams } = new URL(req.url);
    const contact = searchParams.get("contact");
    const isAdminHeader = req.headers.get("x-tavistra-admin") === "true";

    const order = await prisma.order.findFirst({
      where: {
        OR: [{ id }, { orderNumber: id.toUpperCase() }],
      },
      include: {
        items: {
          include: {
            product: true,
          },
        },
        shippingAddress: true,
        payments: true,
      },
    });

    if (!order) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }

    if (!isAdminHeader) {
      const sessionUser = await getAuthenticatedUser(req);
      const isOwner = Boolean(sessionUser && order.userId === sessionUser.id);
      if (!isOwner && !matchesOrderContact(order, contact)) {
        return NextResponse.json(
          { error: "Authentication or matching order contact required." },
          { status: contact ? 403 : 401 }
        );
      }
    }

    return NextResponse.json({
      order: {
        ...order,
        ...deriveOrderStatusPresentation(order),
        qcImagesArray: safeParseQcImages(order.qcImages),
      },
    });
  } catch (error) {
    console.error("GET /api/orders/[id] error:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const body = await req.json();
    const { action, carrierName, awbNumber, qcNotes, qcImages, staffName } = body;
    const actorName = typeof staffName === "string" && staffName.trim() ? staffName.trim() : "Admin Staff";

    const order = await prisma.order.findFirst({
      where: {
        OR: [{ id }, { orderNumber: id.toUpperCase() }],
      },
      include: {
        shippingAddress: true,
        items: true,
      },
    });

    if (!order) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }

    // 1. Production Release (Strict Day 8 IST release from 7-day confirmation grace)
    if (action === "RELEASE_TO_WORKSHOP") {
      if (order.purchaseMode !== PurchaseMode.MADE_TO_ORDER) {
        return NextResponse.json(
          {
            error: "INVALID_MODE",
            message: "Only Made to Order consignments go through workshop production release.",
          },
          { status: 400 }
        );
      }

      if (order.status === OrderStatus.CANCELLED || order.status === OrderStatus.REFUNDED) {
        return NextResponse.json(
          { error: "ORDER_CANCELLED", message: "Cancelled orders cannot be released to production." },
          { status: 400 }
        );
      }

      if (
        order.productionStartedAt ||
        order.status === OrderStatus.IN_PRODUCTION ||
        order.status === OrderStatus.PRODUCTION_COMPLETED ||
        order.status === OrderStatus.AWAITING_DISPATCH ||
        order.status === OrderStatus.DISPATCHED ||
        order.status === OrderStatus.DELIVERED
      ) {
        return NextResponse.json(
          {
            error: "ALREADY_RELEASED",
            message: "Order has already been released to workshop production.",
          },
          { status: 409 }
        );
      }

      if (Number(order.amountPaid) < Number(order.requiredAdvanceAmount)) {
        return NextResponse.json(
          {
            error: "ADVANCE_NOT_VERIFIED",
            message: "Verified minimum 25% production advance is required before workshop release.",
          },
          { status: 400 }
        );
      }

      const grace = computeGraceWindow(order.confirmedAt);
      if (grace.isGraceActive) {
        return NextResponse.json(
          {
            error: "GRACE_WINDOW_ACTIVE",
            message: `Production Release Blocked: 7-day confirmation grace window is still active (${grace.graceDaysRemaining} day(s) remaining). Physical workshop crafting may start on Day 8${grace.releaseEligibleDate ? ` (${grace.releaseEligibleDate})` : ""}.`,
            graceDaysRemaining: grace.graceDaysRemaining,
            releaseEligibleDate: grace.releaseEligibleDate,
          },
          { status: 400 }
        );
      }

      const updated = await prisma.$transaction(async (tx) => {
        const resOrder = await tx.order.update({
          where: { id: order.id },
          data: {
            status: OrderStatus.IN_PRODUCTION,
            productionStartedAt: new Date(),
          },
        });
        await tx.auditLog.create({
          data: {
            action: "PRODUCTION_RELEASE",
            entityType: "Order",
            entityId: order.orderNumber,
            payloadJson: JSON.stringify({
              staff: actorName,
              previousStatus: order.status,
              newStatus: OrderStatus.IN_PRODUCTION,
            }),
          },
        });
        return resOrder;
      });

      return NextResponse.json({
        success: true,
        message: "Order successfully released to workshop crafting.",
        order: { ...updated, ...deriveOrderStatusPresentation(updated) },
      });
    }

    // 2. Upload / Update Workshop QC Inspection Photos & Notes
    if (action === "UPDATE_QC") {
      if (order.status === OrderStatus.CANCELLED || order.status === OrderStatus.REFUNDED) {
        return NextResponse.json(
          { error: "ORDER_CANCELLED", message: "Cannot publish QC inspection on a cancelled order." },
          { status: 400 }
        );
      }

      const cleanedImages = Array.isArray(qcImages)
        ? qcImages.filter((u): u is string => typeof u === "string" && u.trim().length > 0).map((u) => u.trim())
        : null;

      const balanceDue = Number(order.balanceAmount);
      const nextStatus =
        order.status === OrderStatus.DISPATCHED || order.status === OrderStatus.DELIVERED
          ? order.status
          : balanceDue <= 0
          ? OrderStatus.AWAITING_DISPATCH
          : OrderStatus.PRODUCTION_COMPLETED;

      const updated = await prisma.$transaction(async (tx) => {
        const resOrder = await tx.order.update({
          where: { id: order.id },
          data: {
            qcNotes: typeof qcNotes === "string" ? qcNotes.trim() : order.qcNotes,
            qcImages: cleanedImages !== null ? JSON.stringify(cleanedImages) : order.qcImages,
            status: nextStatus,
            productionCompletedAt: order.productionCompletedAt || new Date(),
          },
        });

        await tx.auditLog.create({
          data: {
            action: "QC_PHOTOS_PUBLISHED",
            entityType: "Order",
            entityId: order.orderNumber,
            payloadJson: JSON.stringify({
              staff: actorName,
              imageCount: cleanedImages ? cleanedImages.length : safeParseQcImages(order.qcImages).length,
              newStatus: nextStatus,
            }),
          },
        });

        return resOrder;
      });

      sendQcPhotosReadyEmail({
        orderNumber: order.orderNumber,
        customerName: order.shippingAddress?.fullName || "Client",
        customerEmail: order.customerEmail,
        qcNotes: typeof qcNotes === "string" ? qcNotes.trim() : order.qcNotes || undefined,
        balanceDueRupees: Number(order.balanceAmount),
      }).catch((err) => console.warn("QC email dispatch error:", err));

      return NextResponse.json({
        success: true,
        message: "Workshop QC inspection photos and notes updated successfully.",
        order: {
          ...updated,
          qcImages: safeParseQcImages(updated.qcImages),
          ...deriveOrderStatusPresentation(updated),
        },
      });
    }

    // 3. Carrier Handover & Dispatch (STRICT 100% PAYMENT GATE)
    if (action === "DISPATCH") {
      if (order.status === OrderStatus.CANCELLED || order.status === OrderStatus.REFUNDED) {
        return NextResponse.json(
          { error: "ORDER_CANCELLED", message: "Cancelled orders cannot be dispatched." },
          { status: 400 }
        );
      }

      const balanceDue = Number(order.balanceAmount);
      if (balanceDue > 0) {
        return NextResponse.json(
          {
            error: "DISPATCH_BLOCKED",
            message: `Dispatch Blocked — 100% Payment Required. Balance Due: ₹${balanceDue.toLocaleString("en-IN")} (paid: ₹${Number(order.amountPaid).toLocaleString("en-IN")}).`,
            balanceDue,
          },
          { status: 400 }
        );
      }

      if (!awbNumber || !String(awbNumber).trim()) {
        return NextResponse.json(
          { error: "AWB tracking number is required for dispatch." },
          { status: 400 }
        );
      }

      const finalCarrier = (carrierName && String(carrierName).trim()) || order.carrierName || "Blue Dart Fragile Surface";
      const finalAwb = String(awbNumber).trim().toUpperCase();

      const updated = await prisma.$transaction(async (tx) => {
        const resOrder = await tx.order.update({
          where: { id: order.id },
          data: {
            carrierName: finalCarrier,
            trackingNumber: finalAwb,
            status: OrderStatus.DISPATCHED,
            dispatchedAt: new Date(),
          },
        });
        await tx.auditLog.create({
          data: {
            action: "AWB_ASSIGNED",
            entityType: "Order",
            entityId: order.orderNumber,
            payloadJson: JSON.stringify({
              staff: actorName,
              carrierName: finalCarrier,
              awbNumber: finalAwb,
            }),
          },
        });
        return resOrder;
      });

      return NextResponse.json({
        success: true,
        message: `Consignment assigned to ${updated.carrierName} with AWB ${updated.trackingNumber}.`,
        order: { ...updated, ...deriveOrderStatusPresentation(updated) },
      });
    }

    // 3b. Authorize for Crating & Courier Dispatch (STRICT 100% PAYMENT GATE)
    if (action === "AUTHORIZE_DISPATCH") {
      if (order.status === OrderStatus.CANCELLED || order.status === OrderStatus.REFUNDED) {
        return NextResponse.json(
          { error: "ORDER_CANCELLED", message: "Cancelled orders cannot be authorized for dispatch." },
          { status: 400 }
        );
      }

      const balanceDue = Number(order.balanceAmount);
      if (balanceDue > 0) {
        return NextResponse.json(
          {
            error: "DISPATCH_BLOCKED",
            message: `Blocked: Cannot authorize dispatch until 100% balance (₹${balanceDue.toLocaleString("en-IN")}) is verified.`,
            balanceDue,
          },
          { status: 400 }
        );
      }

      if (order.status === OrderStatus.DISPATCHED || order.status === OrderStatus.DELIVERED) {
        return NextResponse.json(
          { error: "ALREADY_DISPATCHED", message: "Order is already dispatched or delivered." },
          { status: 409 }
        );
      }

      const updated = await prisma.$transaction(async (tx) => {
        const resOrder = await tx.order.update({
          where: { id: order.id },
          data: {
            status: OrderStatus.AWAITING_DISPATCH,
            productionCompletedAt: order.productionCompletedAt || new Date(),
          },
        });
        await tx.auditLog.create({
          data: {
            action: "STAGE_GATE_PASS_DISPATCH",
            entityType: "Order",
            entityId: order.orderNumber,
            payloadJson: JSON.stringify({
              staff: actorName,
              previousStatus: order.status,
              newStatus: OrderStatus.AWAITING_DISPATCH,
            }),
          },
        });
        return resOrder;
      });

      return NextResponse.json({
        success: true,
        message: `Consignment ${order.orderNumber} authorized for crating & courier AWB generation.`,
        order: { ...updated, ...deriveOrderStatusPresentation(updated) },
      });
    }

    // 4. Mark Consignment Delivered
    if (action === "MARK_DELIVERED") {
      if (order.status !== OrderStatus.DISPATCHED) {
        return NextResponse.json(
          { error: "INVALID_STATE", message: "Only dispatched orders can be marked delivered." },
          { status: 400 }
        );
      }

      const updated = await prisma.$transaction(async (tx) => {
        const resOrder = await tx.order.update({
          where: { id: order.id },
          data: {
            status: OrderStatus.DELIVERED,
            deliveredAt: new Date(),
          },
        });
        await tx.auditLog.create({
          data: {
            action: "ORDER_DELIVERED",
            entityType: "Order",
            entityId: order.orderNumber,
            payloadJson: JSON.stringify({ staff: actorName }),
          },
        });
        return resOrder;
      });

      return NextResponse.json({
        success: true,
        message: `Order ${order.orderNumber} marked delivered.`,
        order: { ...updated, ...deriveOrderStatusPresentation(updated) },
      });
    }

    // 5. Pre-production / Pre-dispatch 100% refund cancellation
    if (action === "CANCEL_ORDER") {
      const { refundReference, refundGateway, refundNotes } = body;
      if (order.status === OrderStatus.CANCELLED || order.status === OrderStatus.REFUNDED) {
        return NextResponse.json(
          { error: "ALREADY_CANCELLED", message: "Order is already cancelled." },
          { status: 400 }
        );
      }
      if (order.status === OrderStatus.DISPATCHED || order.status === OrderStatus.DELIVERED) {
        return NextResponse.json(
          { error: "ALREADY_DISPATCHED", message: "Dispatched consignments cannot be pre-production cancelled." },
          { status: 400 }
        );
      }
      if (
        order.purchaseMode === PurchaseMode.MADE_TO_ORDER &&
        (order.status === OrderStatus.IN_PRODUCTION ||
          order.status === OrderStatus.PRODUCTION_COMPLETED ||
          order.status === OrderStatus.AWAITING_DISPATCH)
      ) {
        return NextResponse.json(
          {
            error: "PRODUCTION_STARTED",
            message: "Workshop production has already started; pre-production grace cancellation is closed.",
          },
          { status: 400 }
        );
      }

      const updated = await prisma.$transaction(async (tx) => {
        await tx.order.update({
          where: { id: order.id },
          data: {
            status: OrderStatus.CANCELLED,
            cancelledAt: new Date(),
            balanceAmount: 0,
          },
        });

        const paidRupees = Number(order.amountPaid);
        const resolvedRef = refundReference || `REF-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
        const resolvedGateway = refundGateway || "PHONEPE_REFUND";
        const resolvedNotes = refundNotes || "100% pre-production / pre-dispatch statutory refund.";

        if (paidRupees > 0) {
          await tx.payment.create({
            data: {
              orderId: order.id,
              paymentType: PaymentType.REFUND,
              amount: paidRupees,
              status: PaymentStatus.COMPLETED,
              gateway: resolvedGateway,
              gatewayTransactionId: resolvedRef,
              verifiedAt: new Date(),
              notes: resolvedNotes,
            },
          });
        }

        // Restore inventory if Ready Stock order is cancelled before dispatch
        if (order.purchaseMode === PurchaseMode.READY_STOCK) {
          for (const item of order.items) {
            if (!item.variantId) continue;
            const ledger = await tx.inventoryLedger.findUnique({
              where: { variantId: item.variantId },
            });
            if (ledger) {
              await tx.inventoryLedger.update({
                where: { id: ledger.id },
                data: { availableStock: { increment: item.quantity } },
              });
              await tx.stockMovement.create({
                data: {
                  inventoryLedgerId: ledger.id,
                  type: StockMovementType.RETURN_RESTOCK,
                  quantity: item.quantity,
                  referenceId: order.orderNumber,
                  notes: `Pre-dispatch cancellation restock (${order.orderNumber})`,
                },
              });
            }
          }
        }

        // Sync linked QuoteProposal and BulkInquiry status
        let originatingQuoteNumber = (order as any).quoteNumber || null;
        const linkedQuote = await tx.quoteProposal.findFirst({
          where: {
            OR: [
              { linkedOrderId: order.id },
              ...(originatingQuoteNumber ? [{ quoteNumber: originatingQuoteNumber }] : []),
            ],
          },
        });

        if (linkedQuote) {
          if (!originatingQuoteNumber) {
            originatingQuoteNumber = linkedQuote.quoteNumber;
          }
          if (linkedQuote.inquiryId) {
            await tx.bulkInquiry.update({
              where: { id: linkedQuote.inquiryId },
              data: { status: "ORDER_CANCELLED" },
            });
          }
        }

        await tx.auditLog.create({
          data: {
            action: "ORDER_CANCELLED_REFUND",
            entityType: "Order",
            entityId: order.orderNumber,
            payloadJson: JSON.stringify({
              staff: actorName,
              refundAmountRupees: paidRupees,
              refundReference: resolvedRef,
              originatingQuoteNumber,
            }),
          },
        });

        const refreshed = await tx.order.findUniqueOrThrow({
          where: { id: order.id },
          include: { payments: true, items: true, shippingAddress: true },
        });

        return { refreshed, paidRupees, resolvedRef, resolvedGateway, resolvedNotes, originatingQuoteNumber };
      });

      // Send Order Cancellation & 100% Statutory Refund Confirmation Email via Mailpit
      sendOrderCancelledRefundEmail({
        orderNumber: order.orderNumber,
        quoteNumber: updated.originatingQuoteNumber,
        customerName: order.shippingAddress?.fullName || "Client",
        customerEmail: order.customerEmail,
        refundAmountRupees: updated.paidRupees,
        totalAmountRupees: Number(order.totalAmount),
        refundReference: updated.resolvedRef,
        refundGateway: updated.resolvedGateway,
        cancellationReason: updated.resolvedNotes,
        itemsSummary: order.items?.map((i) => i.productId).join(", ") || undefined,
      }).catch((emailErr) => console.warn("Cancellation refund email non-blocking error:", emailErr));

      return NextResponse.json({
        success: true,
        message: "Order cancelled and marked for 100% pre-production refund.",
        order: { ...updated.refreshed, ...deriveOrderStatusPresentation(updated.refreshed) },
      });
    }

    // 6. Record or update refund reference (e.g. Bank UTR / Gateway refund transaction)
    if (action === "RECORD_REFUND" || action === "UPDATE_REFUND") {
      const { refundReference, refundGateway, refundNotes, refundStatus } = body;
      const existingRefund = await prisma.payment.findFirst({
        where: {
          orderId: order.id,
          paymentType: PaymentType.REFUND,
        },
      });

      if (existingRefund) {
        await prisma.payment.update({
          where: { id: existingRefund.id },
          data: {
            gatewayTransactionId: refundReference || existingRefund.gatewayTransactionId,
            gateway: refundGateway || existingRefund.gateway,
            notes: refundNotes || existingRefund.notes,
            status: refundStatus === "PENDING" ? PaymentStatus.PENDING : PaymentStatus.COMPLETED,
            verifiedAt: new Date(),
          },
        });
      } else {
        await prisma.payment.create({
          data: {
            orderId: order.id,
            paymentType: PaymentType.REFUND,
            amount: Number(order.amountPaid),
            status: refundStatus === "PENDING" ? PaymentStatus.PENDING : PaymentStatus.COMPLETED,
            gateway: refundGateway || "PHONEPE_REFUND",
            gatewayTransactionId: refundReference || `REF-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            verifiedAt: new Date(),
            notes: refundNotes || "Manual statutory refund recorded by staff.",
          },
        });
      }

      await prisma.auditLog.create({
        data: {
          action: "ORDER_REFUND_UPDATED",
          entityType: "Order",
          entityId: order.orderNumber,
          payloadJson: JSON.stringify({
            staff: actorName,
            refundReference,
            refundGateway,
          }),
        },
      });

      const updated = await prisma.order.findUniqueOrThrow({
        where: { id: order.id },
        include: { payments: true, items: true, shippingAddress: true },
      });

      return NextResponse.json({
        success: true,
        message: "Refund record updated cleanly.",
        order: { ...updated, ...deriveOrderStatusPresentation(updated) },
      });
    }

    return NextResponse.json({ error: "Invalid action specified." }, { status: 400 });
  } catch (error) {
    console.error("PATCH /api/orders/[id] error:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
