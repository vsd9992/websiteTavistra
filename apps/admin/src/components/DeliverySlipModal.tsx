import { formatPrice } from "../data";
import { ModalFrame } from "./ui/ModalFrame";

interface DeliverySlipOrder {
  id: string;
  orderNumber: string;
  mode: "READY_STOCK" | "MADE_TO_ORDER";
  customerName: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  items: { name: string; quantity: number; priceRupees: number }[];
  totalAmountRupees: number;
  amountPaidRupees: number;
  balanceDueRupees: number;
  status: string;
  carrierName: string;
  awbNumber?: string;
  placedAt: string;
}

interface SellerDetailsSnapshot {
  legalEntityName: string;
  brandName: string;
  gstin: string;
  registeredAddressLine1: string;
  city: string;
  state: string;
  pincode: string;
  supportEmail: string;
}

interface DeliverySlipModalProps {
  order: DeliverySlipOrder | null;
  sellerDetails: SellerDetailsSnapshot;
  staffName: string;
  onClose: () => void;
}

export function DeliverySlipModal({
  order,
  sellerDetails,
  staffName,
  onClose,
}: DeliverySlipModalProps) {
  if (!order) return null;

  const isBalanceCleared = order.balanceDueRupees <= 0;
  const cratingProtocol =
    order.mode === "MADE_TO_ORDER"
      ? "Heavy Custom Timber Crate · 50mm High-Density Foam Liner · Patina Barrier Wrap"
      : "Signature Archival Felt Pouch · Dual-Wall Corrugated Box · Fragile Corner Guards";

  const handlePrint = () => {
    window.print();
  };

  return (
    <ModalFrame
      title={`Consignment Packing & Delivery Slip — ${order.orderNumber}`}
      subtitle={`Issued by ${sellerDetails.brandName} · Dispatch Readiness & Crating Verification`}
      badge={
        <span className={`${isBalanceCleared ? "badge-success" : "badge-warning"} px-2.5 py-0.5 rounded-full text-[10px] font-bold font-mono`}>
          {isBalanceCleared ? "DISPATCH CLEARED · 100% SETTLED" : `HOLD DISPATCH · ₹${order.balanceDueRupees.toLocaleString("en-IN")} BALANCE DUE`}
        </span>
      }
      onClose={onClose}
      maxWidthClass="max-w-2xl"
      zIndexClass="z-[70]"
      footer={
        <>
          <span className="text-[11px] ink-muted">
            Prepared by: <strong className="ink-primary">{staffName}</strong>
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="btn-raised btn-raised-neutral px-4 py-2 text-xs font-semibold"
            >
              Close Slip
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="btn-raised btn-raised-primary px-5 py-2 text-xs font-bold"
            >
              🖨 Print Crating &amp; Delivery Slip
            </button>
          </div>
        </>
      }
    >
      {/* Dispatch Origin & Destination */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="surface-sub rounded-xl p-3.5 space-y-1">
          <span className="text-[10px] font-bold uppercase tracking-wider ink-accent block">
            Dispatch Origin (Studio Entity)
          </span>
          <div className="font-bold ink-primary">{sellerDetails.legalEntityName}</div>
          <div className="ink-secondary">
            {sellerDetails.registeredAddressLine1}, {sellerDetails.city}, {sellerDetails.state} — {sellerDetails.pincode}
          </div>
          <div className="font-mono text-[11px] ink-muted">
            GSTIN: {sellerDetails.gstin} · {sellerDetails.supportEmail}
          </div>
        </div>

        <div className="surface-sub rounded-xl p-3.5 space-y-1">
          <span className="text-[10px] font-bold uppercase tracking-wider ink-accent block">
            Consignee &amp; Destination
          </span>
          <div className="font-bold ink-primary">{order.customerName}</div>
          <div className="ink-secondary">
            {order.address}, {order.city}, {order.state} — <strong className="font-mono ink-primary">{order.pincode}</strong>
          </div>
          <div className="font-mono text-[11px] ink-muted">
            {order.phone} · {order.email}
          </div>
        </div>
      </div>

      {/* Consignment Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
        <div className="surface-inset rounded-xl p-2.5">
          <span className="text-[10px] uppercase font-bold ink-muted block">Order Ref</span>
          <span className="font-mono font-bold ink-primary">{order.orderNumber}</span>
        </div>
        <div className="surface-inset rounded-xl p-2.5">
          <span className="text-[10px] uppercase font-bold ink-muted block">Mode</span>
          <span className="font-semibold ink-primary">{order.mode === "MADE_TO_ORDER" ? "Made to Order" : "Ready Stock"}</span>
        </div>
        <div className="surface-inset rounded-xl p-2.5">
          <span className="text-[10px] uppercase font-bold ink-muted block">Carrier</span>
          <span className="font-semibold ink-primary truncate block">
            {order.carrierName && order.carrierName !== "To be assigned prior to dispatch"
              ? order.carrierName
              : "Unassigned"}
          </span>
        </div>
        <div className="surface-inset rounded-xl p-2.5">
          <span className="text-[10px] uppercase font-bold ink-muted block">AWB Tracking</span>
          <span className="font-mono font-bold ink-accent">{order.awbNumber || "Pending"}</span>
        </div>
      </div>

      {/* Packed Works Table */}
      <div className="rounded-xl border border-theme overflow-hidden">
        <table className="w-full text-left text-xs">
          <thead className="surface-table-head text-[10px] uppercase tracking-wider">
            <tr>
              <th className="py-2.5 px-3">Architectural Article</th>
              <th className="py-2.5 px-3 text-center">Qty</th>
              <th className="py-2.5 px-3 text-right">Declared Value</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-theme">
            {order.items.map((item, idx) => (
              <tr key={idx}>
                <td className="py-2.5 px-3 font-semibold ink-primary">{item.name}</td>
                <td className="py-2.5 px-3 text-center font-mono ink-secondary">{item.quantity}</td>
                <td className="py-2.5 px-3 text-right font-mono font-semibold ink-primary">
                  {formatPrice(item.priceRupees * item.quantity)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Crating Protocol & Workshop QC Sign-Off */}
      <div className="surface-sub rounded-xl p-4 space-y-3">
        <div>
          <span className="text-[10px] font-bold uppercase tracking-wider ink-accent block">
            Protective Crating &amp; Haulage Specification
          </span>
          <p className="text-xs font-medium ink-primary mt-0.5">{cratingProtocol}</p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-theme text-[11px] ink-secondary">
          <div className="flex items-center gap-2">
            <span className="font-mono font-bold ink-primary">[ ]</span>
            <span>Hand-rubbed wax &amp; brass surface QC verified</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="font-mono font-bold ink-primary">[ ]</span>
            <span>Silica moisture sachet &amp; felt liner sealed</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="font-mono font-bold ink-primary">[ ]</span>
            <span>Printed GST Tax Invoice enclosed in pouch</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="font-mono font-bold ink-primary">[ ]</span>
            <span>Fragile / Keep Dry labels &amp; AWB affixed</span>
          </div>
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-theme text-[11px]">
          <span className="ink-secondary">
            Total Order Value: <strong className="ink-primary font-mono">{formatPrice(order.totalAmountRupees)}</strong>
          </span>
          <span className={isBalanceCleared ? "ink-success font-bold" : "ink-danger font-bold"}>
            {isBalanceCleared
              ? `Paid in Full (${formatPrice(order.amountPaidRupees)})`
              : `DO NOT DISPATCH — Balance Due: ${formatPrice(order.balanceDueRupees)}`}
          </span>
        </div>
      </div>
    </ModalFrame>
  );
}
