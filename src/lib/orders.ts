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
 * Payment approval (payment_review → confirmed) arrives with Phase 3.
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
    capacity_unavailable: "The reserved stock or slot has been taken since this order expired, so it can't be confirmed.",
    slot_unavailable: "That slot is full or closed. Pick another slot.",
    insufficient_capacity: "Not enough left in today's batch for that quantity.",
    batch_unavailable: "That product isn't open for ordering right now (past cut-off or paused).",
    product_unavailable: "A product in the cart isn't available for that date.",
    business_closed: "This business isn't accepting orders yet.",
    method_disabled: "That fulfilment method isn't offered.",
    invalid_order: message.slice(message.indexOf(":") + 1).trim(),
    order_not_found: "Order not found.",
    capacity_below_held: "Capacity can't be lower than what's already booked.",
  };
  return map[code] ?? "Something went wrong. Please try again.";
}
