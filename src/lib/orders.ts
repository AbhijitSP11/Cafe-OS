import type { Permission } from "@/lib/auth/permissions";

export const ORDER_STATUSES = [
  "draft", "reserved", "payment_pending", "payment_review", "confirmed", "preparing",
  "ready", "dispatched", "completed", "cancelled", "expired", "payment_rejected",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  draft: "Draft",
  reserved: "Reserved",
  payment_pending: "Awaiting payment",
  payment_review: "Payment review",
  confirmed: "Confirmed",
  preparing: "Preparing",
  ready: "Ready",
  dispatched: "Dispatched",
  completed: "Completed",
  cancelled: "Cancelled",
  expired: "Expired",
  payment_rejected: "Payment rejected",
};

export const ORDER_STATUS_VARIANT: Record<OrderStatus, "default" | "secondary" | "success" | "warning" | "destructive" | "outline" | "info"> = {
  draft: "outline",
  reserved: "secondary",
  payment_pending: "warning",
  payment_review: "warning",
  confirmed: "info",
  preparing: "default",
  ready: "success",
  dispatched: "success",
  completed: "secondary",
  cancelled: "destructive",
  expired: "outline",
  payment_rejected: "destructive",
};

/** Mirror of public.order_transitions, for showing buttons. The database is the authority. */
export const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  draft: ["reserved"],
  reserved: ["payment_pending", "expired", "cancelled"],
  payment_pending: ["payment_review", "expired", "cancelled"],
  payment_review: ["confirmed", "payment_rejected", "cancelled"],
  payment_rejected: ["payment_review", "cancelled"],
  confirmed: ["preparing", "cancelled"],
  preparing: ["ready"],
  ready: ["dispatched", "completed"],
  dispatched: ["completed"],
  completed: [],
  cancelled: [],
  expired: [],
};

/**
 * Which permission a dashboard user needs to move an order INTO a status.
 * Statuses missing here can't be set from the dashboard (system/customer only).
 * Payment approval (payment_review → confirmed / payment_rejected) goes
 * through verify_payment / reject_payment on the Payments screen instead.
 */
export const TRANSITION_PERMISSION: Partial<Record<OrderStatus, Permission>> = {
  cancelled: "orders.manage",
  preparing: "kitchen.operate",
  ready: "kitchen.operate",
  dispatched: "kitchen.operate",
  completed: "kitchen.operate",
};

export const CANCEL_REASONS = [
  { value: "customer_request", label: "Customer asked to cancel" },
  { value: "out_of_stock", label: "Out of stock / can't fulfil" },
  { value: "duplicate", label: "Duplicate order" },
  { value: "payment_issue", label: "Payment issue" },
  { value: "business_closed", label: "Business closed" },
  { value: "other", label: "Other" },
] as const;

export const OPEN_STATUSES: OrderStatus[] = ["reserved", "payment_pending", "payment_review", "confirmed", "preparing", "ready", "dispatched"];

/** Turn a Postgres error message from the order functions into something a person can act on. */
export function friendlyOrderError(message: string): string {
  const code = message.split(":")[0];
  const map: Record<string, string> = {
    invalid_transition: "That status change isn't allowed from the order's current state.",
    capacity_unavailable: "The held stock or slot lapsed and has since been sold, so this order can't be confirmed. Reject the payment or cancel and refund.",
    slot_unavailable: "That slot is full or closed. Pick another slot.",
    insufficient_capacity: "Not enough left in today's batch for that quantity.",
    batch_unavailable: "That product isn't open for ordering right now (past cut-off or paused).",
    product_unavailable: "A product in the cart isn't available for that date.",
    business_closed: "This business isn't accepting orders yet.",
    method_disabled: "That fulfilment method isn't offered.",
    invalid_order: message.slice(message.indexOf(":") + 1).trim(),
    order_not_found: "Order not found.",
    capacity_below_held: "Capacity can't be lower than what's already booked.",
    invalid_utr: "A UPI reference (UTR) is 12 digits.",
    order_expired: "This order expired before payment was submitted. Please place it again.",
    already_submitted: "A payment for this order is already being checked.",
    payment_not_expected: "This order isn't waiting for a payment.",
    submission_not_found: "Payment not found.",
    submission_closed: "This payment has already been reviewed.",
    utr_already_verified: "This UTR has already been approved for another order. Reject this payment.",
    reason_required: "Give a reason for rejecting the payment.",
  };
  return map[code] ?? "Something went wrong. Please try again.";
}

export const REJECT_REASONS = [
  { value: "utr_not_found", label: "UTR not found in my bank app" },
  { value: "amount_mismatch", label: "Amount doesn't match" },
  { value: "screenshot_unclear", label: "Screenshot unclear or doesn't match" },
  { value: "duplicate_utr", label: "UTR already used" },
  { value: "other", label: "Other" },
] as const;

export function reasonLabel(note: string | null | undefined): string | null {
  if (!note) return null;
  return (
    CANCEL_REASONS.find((r) => r.value === note)?.label ??
    REJECT_REASONS.find((r) => r.value === note)?.label ??
    note
  );
}

/** Plain-language payment states for staff screens. */
export const PAYMENT_STATUS_LABEL: Record<string, string> = {
  not_initiated: "Not started",
  awaiting_submission: "Waiting for the customer to pay",
  submitted: "UPI reference received",
  under_review: "Being checked",
  verified: "Approved",
  rejected: "Rejected",
  refunded: "Refunded",
};

/** Where an order came from, as shown to staff. */
export const ORDER_SOURCE_LABEL: Record<string, string> = { whatsapp: "WhatsApp", simulator: "the simulator", dashboard: "the dashboard" };
