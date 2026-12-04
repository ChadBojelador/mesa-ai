export const VALID_TRANSITIONS = new Map([
  ["confirmed", new Set(["preparing", "cancelled"])],
  ["preparing", new Set(["ready"])],
  ["ready", new Set(["completed"])],
  ["pending", new Set(["cancelled"])],
]);

export function isValidStatusTransition(from, to) { return VALID_TRANSITIONS.get(from)?.has(to) ?? false; }
export function canEnterKitchen(order) { return order.paymentStatus === "paid" && order.orderStatus === "confirmed"; }
export function isExpired(order, now = new Date()) { return order.paymentStatus === "unpaid" && order.orderStatus === "pending" && !!order.expiresAt && new Date(order.expiresAt) <= now; }
// Same rule for a raw orders row (snake_case). Reads use it to call expire_unpaid_orders()
// only when a fetched order is actually overdue, instead of on every poll.
export function isExpiredRow(row, now = new Date()) { return !!row && isExpired({ paymentStatus: row.payment_status, orderStatus: row.order_status, expiresAt: row.expires_at }, now); }
export function hasTrackingPermission(expectedToken, suppliedToken) { return typeof suppliedToken === "string" && suppliedToken === expectedToken; }
export function canCreatePayment(order) { return order.paymentStatus === "unpaid" && order.orderStatus === "pending"; }

// Mirrors cancel_unpaid_order(): only a pending, unpaid order can be cancelled.
// Paid orders need a refund flow, which v1 does not have.
export function canCancelUnpaid(order) { return order.paymentStatus === "unpaid" && order.orderStatus === "pending"; }

export const CANCEL_REASON_MAX_LENGTH = 200;

// Trim an optional cancel reason. Returns null for blank, throws a 400 for bad input.
export function normalizeCancelReason(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || value.length > CANCEL_REASON_MAX_LENGTH) {
    const error = new Error(`reason must be text of at most ${CANCEL_REASON_MAX_LENGTH} characters.`);
    error.statusCode = 400; error.code = "VALIDATION_ERROR"; error.details = { field: "reason" };
    throw error;
  }
  return value.trim() || null;
}
