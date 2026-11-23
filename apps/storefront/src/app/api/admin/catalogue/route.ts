import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@tavistra/db";

export async function GET() {
  try {
    const products = await prisma.product.findMany({
      include: {
        category: true,
        images: {
          orderBy: { sortOrder: "asc" },
        },
        variants: {
          include: {
            inventoryLedger: true,
          },
          orderBy: { createdAt: "asc" },
        },
      },
      orderBy: { createdAt: "asc" },
    });

    // Load persisted delivery zone governance settings from PostgreSQL SystemSetting
    const zoneSettings = await prisma.systemSetting.findMany({
      where: { key: { startsWith: "ZONE_GOVERNANCE_" } },
    });
    const zoneGovernanceMap = new Map<string, string[]>();
    for (const zs of zoneSettings) {
      const pid = zs.key.replace("ZONE_GOVERNANCE_", "");
      try {
        const parsed = JSON.parse(zs.value);
        if (Array.isArray(parsed)) {
          zoneGovernanceMap.set(pid, parsed);
        }
      } catch {}
    }

    const items = products.map((p) => {
      const primaryVariant = p.variants[0];
      const availableStock = p.variants.reduce(
        (sum, v) => sum + (v.inventoryLedger?.availableStock ?? 0),
        0
      );
      const reservedStock = p.variants.reduce(
        (sum, v) => sum + (v.inventoryLedger?.reservedStock ?? 0),
        0
      );

      const variantPrices = p.variants.map((v) => Number(v.taxInclusivePrice));
      const minPrice = variantPrices.length > 0 ? Math.min(...variantPrices) : Number(p.taxInclusivePrice);
      const maxPrice = variantPrices.length > 0 ? Math.max(...variantPrices) : Number(p.taxInclusivePrice);

      const primaryImage = p.images.find((img) => img.isPrimary) || p.images[0];

      return {
        id: p.id,
        slug: p.slug,
        sku: p.sku,
        name: p.title,
        category: p.category.name,
        categorySlug: p.category.slug,
        subcategory: p.subcategory || null,
        productType: p.productType || null,
        mode: p.primaryMode,
        priceRupees: Number(p.taxInclusivePrice),
        minPriceRupees: minPrice,
        maxPriceRupees: maxPrice,
        isVariablePrice: minPrice !== maxPrice,
        availableStock,
        reservedStock,
        isPublished: p.isPublished,
        primaryImageUrl: primaryImage ? primaryImage.url : null,
        imageUrls: p.images.map((img) => img.url),
        shortDescription: p.shortDescription,
        fullDescription: p.fullDescription,
        materials: p.materialDescription.split(",").map((m) => m.trim()),
        dimensions: p.dimensions,
        weightGrams: p.weightGrams,
        packedWeightKg: Math.round((p.weightGrams / 1000 + 0.4) * 10) / 10,
        packedVolumetricKg: Math.round(((p.lengthMm * p.widthMm * p.heightMm) / 5000000) * 10) / 10,
        allowedDeliveryZones: zoneGovernanceMap.get(p.id) || [
          "ZONE_A",
          "ZONE_B",
          "ZONE_C",
          "ZONE_D",
          "ZONE_E",
        ],
        returnPolicy:
          p.isReturnable && typeof p.returnWindowDays === "number" && p.returnWindowDays > 0
            ? `${p.returnWindowDays}-Day Return Guarantee`
            : "Crafted to Order / Non-returnable",
        variants: p.variants.map((v) => {
          let variantImages: string[] = [];
          if (v.imageUrls) {
            try {
              const parsed = JSON.parse(v.imageUrls);
              if (Array.isArray(parsed) && parsed.length > 0) {
                variantImages = parsed;
              }
            } catch {}
          }
          if (variantImages.length === 0 && v.imageUrl) {
            variantImages = [v.imageUrl];
          }
          return {
            id: v.id,
            sku: v.sku,
            title: v.title,
            materialFinish: v.materialFinish,
            color: v.color,
            imageUrl: v.imageUrl,
            imageUrls: variantImages,
            priceRupees: Number(v.taxInclusivePrice),
            stock: v.inventoryLedger?.availableStock ?? 0,
            description: v.description || undefined,
            dimensions: v.dimensions || undefined,
            weightGrams: v.weightGrams ?? undefined,
            isPublished: v.isPublished,
          };
        }),
        markdownFile: `docs/products/${p.slug}/${p.slug}.md`,
      };
    });

    return NextResponse.json({ catalogue: items });
  } catch (error) {
    console.error("GET /api/admin/catalogue error:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const body = await request.json();
    const { id, isPublished, priceRupees, fullDescription, staffName, allowedDeliveryZones } = body;

    if (!id) {
      return NextResponse.json({ error: "Product id is required" }, { status: 400 });
    }

    const updateData: {
      isPublished?: boolean;
      taxInclusivePrice?: number;
      fullDescription?: string;
    } = {};

    if (typeof isPublished === "boolean") {
      updateData.isPublished = isPublished;
    }
    if (typeof priceRupees === "number") {
      updateData.taxInclusivePrice = priceRupees;
    }
    if (typeof fullDescription === "string") {
      updateData.fullDescription = fullDescription;
    }

    const targetProduct = await prisma.product.findFirst({
      where: {
        OR: [{ id }, { slug: id }, { sku: id }],
      },
    });

    if (!targetProduct) {
      return NextResponse.json({ error: `Product '${id}' not found in catalogue database` }, { status: 404 });
    }

    let updated = targetProduct;
    if (Object.keys(updateData).length > 0) {
      updated = await prisma.product.update({
        where: { id: targetProduct.id },
        data: updateData,
      });

      // Immutable audit record
      await prisma.auditLog.create({
        data: {
          action: typeof isPublished === "boolean" ? "CATALOGUE_PUBLISH_TOGGLE" : "CATALOGUE_SPEC_UPDATE",
          entityType: "Product",
          entityId: updated.slug,
          payloadJson: JSON.stringify({
            updatedFields: updateData,
            staff: staffName || "Admin Staff",
          }),
        },
      });
    }

    // Persist Delivery Zone Governance if provided
    if (Array.isArray(allowedDeliveryZones)) {
      await prisma.systemSetting.upsert({
        where: { key: `ZONE_GOVERNANCE_${targetProduct.id}` },
        update: { value: JSON.stringify(allowedDeliveryZones) },
        create: {
          key: `ZONE_GOVERNANCE_${targetProduct.id}`,
          value: JSON.stringify(allowedDeliveryZones),
          description: `Delivery zone governance matrix for product ${targetProduct.slug}`,
        },
      });

      await prisma.auditLog.create({
        data: {
          action: "ZONE_GOVERNANCE_UPDATE",
          entityType: "Product",
          entityId: targetProduct.slug,
          payloadJson: JSON.stringify({
            allowedDeliveryZones,
            staff: staffName || "Admin Staff",
          }),
        },
      });
    }

    return NextResponse.json({ success: true, product: updated });
  } catch (error) {
    console.error("PATCH /api/admin/catalogue error:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
