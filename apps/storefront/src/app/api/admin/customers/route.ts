import { NextResponse } from "next/server";
import { prisma } from "@tavistra/db";

export async function GET() {
  try {
    // 1. Fetch registered users with addresses and orders
    const users = await prisma.user.findMany({
      include: {
        addresses: {
          orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
        },
        orders: {
          select: {
            id: true,
            orderNumber: true,
            totalAmount: true,
            status: true,
            createdAt: true,
          },
          orderBy: { createdAt: "desc" },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    const registeredEmails = new Set(users.map((u) => u.email.toLowerCase()));

    const registeredCustomers = users.map((u) => {
      const defaultAddr = u.addresses.find((a) => a.isDefault) || u.addresses[0];
      const lifetimeSpendRupees = u.orders.reduce(
        (sum, o) => sum + Number(o.totalAmount),
        0
      );

      return {
        id: u.id,
        name: u.name || "Client",
        email: u.email,
        phone: u.phone || (defaultAddr?.phone ?? "N/A"),
        gstin: u.gstin || undefined,
        practiceOrStudio: u.practiceOrStudio || undefined,
        emailVerified: Boolean(u.emailVerifiedAt),
        city: defaultAddr?.city || "—",
        state: defaultAddr?.state || "—",
        pincode: defaultAddr?.pincode || "—",
        totalOrders: u.orders.length,
        lifetimeSpendRupees,
        totalSpentRupees: lifetimeSpendRupees,
        addresses: u.addresses.map((a) => ({
          id: a.id,
          label: a.label,
          fullName: a.fullName,
          phone: a.phone,
          addressLine1: a.addressLine1,
          addressLine2: a.addressLine2 || undefined,
          city: a.city,
          state: a.state,
          pincode: a.pincode,
          isDefault: a.isDefault,
        })),
        isRegistered: Boolean(u.passwordHash || u.emailVerifiedAt),
        joinedAt: u.createdAt.toLocaleDateString("en-IN", {
          day: "numeric",
          month: "short",
          year: "numeric",
        }),
      };
    });

    // 2. Query orders placed by guests (either userId is null or email not in registered users)
    const guestOrders = await prisma.order.findMany({
      where: {
        OR: [
          { userId: null },
          { customerEmail: { notIn: Array.from(registeredEmails) } },
        ],
      },
      include: {
        shippingAddress: true,
      },
      orderBy: { createdAt: "desc" },
    });

    // Group guest orders by customerEmail
    const guestMap = new Map<
      string,
      {
        email: string;
        phone: string;
        name: string;
        orders: Array<{
          id: string;
          orderNumber: string;
          totalAmount: number;
          status: string;
          createdAt: Date;
        }>;
        addresses: Map<string, any>;
        earliestDate: Date;
      }
    >();

    for (const order of guestOrders) {
      const emailKey = order.customerEmail.toLowerCase().trim();
      // Skip if this email belongs to a registered user
      if (registeredEmails.has(emailKey)) continue;

      let entry = guestMap.get(emailKey);
      if (!entry) {
        entry = {
          email: order.customerEmail,
          phone: order.customerPhone || order.shippingAddress?.phone || "N/A",
          name: order.shippingAddress?.fullName || "Guest Client",
          orders: [],
          addresses: new Map(),
          earliestDate: order.createdAt,
        };
        guestMap.set(emailKey, entry);
      }

      entry.orders.push({
        id: order.id,
        orderNumber: order.orderNumber,
        totalAmount: Number(order.totalAmount),
        status: order.status,
        createdAt: order.createdAt,
      });

      if (order.createdAt < entry.earliestDate) {
        entry.earliestDate = order.createdAt;
      }

      if (order.shippingAddress) {
        const addr = order.shippingAddress;
        if (!entry.addresses.has(addr.id)) {
          entry.addresses.set(addr.id, {
            id: addr.id,
            label: "Checkout Address",
            fullName: addr.fullName,
            phone: addr.phone,
            addressLine1: addr.addressLine1,
            addressLine2: addr.addressLine2 || undefined,
            city: addr.city,
            state: addr.state,
            pincode: addr.pincode,
            isDefault: false,
          });
        }
      }
    }

    const guestCustomers = Array.from(guestMap.values()).map((g) => {
      const addresses = Array.from(g.addresses.values());
      const primaryAddr = addresses[0];
      const lifetimeSpendRupees = g.orders.reduce((sum, o) => sum + o.totalAmount, 0);

      return {
        id: `guest_${Buffer.from(g.email).toString("hex").slice(0, 16)}`,
        name: g.name,
        email: g.email,
        phone: g.phone,
        gstin: undefined,
        practiceOrStudio: undefined,
        emailVerified: false,
        city: primaryAddr?.city || "—",
        state: primaryAddr?.state || "—",
        pincode: primaryAddr?.pincode || "—",
        totalOrders: g.orders.length,
        lifetimeSpendRupees,
        totalSpentRupees: lifetimeSpendRupees,
        addresses,
        isRegistered: false,
        joinedAt: g.earliestDate.toLocaleDateString("en-IN", {
          day: "numeric",
          month: "short",
          year: "numeric",
        }),
      };
    });

    return NextResponse.json({
      customers: [...registeredCustomers, ...guestCustomers],
    });
  } catch (error) {
    console.error("GET /api/admin/customers error:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
