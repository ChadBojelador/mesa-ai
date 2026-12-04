import { supabase } from "../../config/supabase.js";
import { createAuthError } from "../../lib/errors.js";
import { STAFF_ORDER_COLUMNS, formatPaymentResult, formatStaffOrder } from "../../lib/staff-orders.js";
import { isExpiredRow } from "../../lib/order-rules.js";
import { createOrder, getCustomerMenu } from "../orders/orders.service.js";

// Expire overdue unpaid orders so the cashier never sees one that can no longer be paid.
async function expireUnpaidOrders() {
  const { error } = await supabase.rpc("expire_unpaid_orders");
  if (error) throw error;
}

// Run a read, and only when it returns an overdue unpaid order, expire it and
// read again. The cashier screen polls these reads, and the background job and
// pg_cron already expire orders every minute, so most reads skip the RPC.
async function readWithExpiry(read, rowsOf) {
  const first = await read();
  if (first.error) throw first.error;
  if (!rowsOf(first.data).some((row) => isExpiredRow(row))) return first.data;
  await expireUnpaidOrders();
  const second = await read();
  if (second.error) throw second.error;
  return second.data;
}

// Load one order for the cashier after a QR scan or typed reference.
export async function getOrderForCashier(orderRef) {
  const data = await readWithExpiry(
    () => supabase.from("orders").select(STAFF_ORDER_COLUMNS).eq("order_ref", orderRef).maybeSingle(),
    (row) => (row ? [row] : [])
  );
  if (!data) throw createAuthError(404, "ORDER_NOT_FOUND", "No order matches that reference.");
  return formatStaffOrder(data);
}

// Active tables and the orderable menu, for building a manual order at the counter.
export async function getManualOrderOptions() {
  const [{ data: tables, error }, categories] = await Promise.all([
    supabase
      .from("dining_tables")
      .select("table_code,label")
      .eq("is_active", true)
      .order("table_code", { ascending: true }),
    getCustomerMenu(),
  ]);
  if (error) throw error;
  return {
    tables: (tables || []).map((table) => ({ code: table.table_code, label: table.label })),
    categories,
  };
}

// Create an order on behalf of a walk-in customer. It goes through the same
// create_order RPC as a QR order, so pricing, stock and table checks match,
// and it starts pending + unpaid so the normal payment step sends it to the kitchen.
export async function createManualOrder(validated) {
  const { isNew, order } = await createOrder(validated);
  return { isNew, order: await getOrderForCashier(order.orderRef) };
}

// List unpaid pending orders waiting at the counter, oldest first.
export async function listPendingPayments() {
  const data = await readWithExpiry(
    () =>
      supabase
        .from("orders")
        .select(STAFF_ORDER_COLUMNS)
        .eq("order_status", "pending")
        .eq("payment_status", "unpaid")
        .order("created_at", { ascending: true })
        .limit(50),
    (rows) => rows || []
  );
  return (data || []).map(formatStaffOrder);
}

export async function confirmPayment({ orderRef, method, amountTendered, referenceNumber, staffId, scannedAt }) {
  const { data, error } = await supabase.rpc("confirm_order_payment", {
    p_order_ref: orderRef, p_method: method, p_amount_tendered: amountTendered,
    p_reference_number: referenceNumber || null, p_confirmed_by: staffId,
    p_scanned_at: scannedAt || null,
  });
  if (!error) return formatPaymentResult(data);
  const code = String(error.message || "").match(/(ORDER_NOT_FOUND|PAYMENT_NOT_ALLOWED|INSUFFICIENT_TENDERED)/)?.[1];
  if (code) throw createAuthError(code === "ORDER_NOT_FOUND" ? 404 : 409, code, code === "INSUFFICIENT_TENDERED" ? "Cash tendered is below the order total." : code === "ORDER_NOT_FOUND" ? "No order matches that reference." : "This order cannot be paid in its current state.");
  throw error;
}
