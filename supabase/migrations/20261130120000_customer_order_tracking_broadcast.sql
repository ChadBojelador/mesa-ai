/*
migration: 20261130120000_customer_order_tracking_broadcast.sql
purpose: Push live order status to the customer tracking page.
  Customer phones are anonymous, so they cannot receive postgres_changes on
  orders (RLS only lets active staff read them). Instead, a trigger sends a
  Supabase Realtime broadcast whenever an order's order_status or
  payment_status changes. The topic is
  'order-tracking:' || sha256(tracking_token), which only the phone holding
  the tracking token can derive (the Express API hands it out with the order).
  The payload is a signal only (order ref and status); the page still loads
  the order from GET /api/orders/:orderRef.
depends on: 20261129100000_cashier_kitchen_realtime.sql (orders realtime), 20261130110000_staff_photos.sql (order only)
affected tables: orders (AFTER UPDATE trigger)
notes: Uses public broadcast channels, so "Allow public access" must stay on in
  Supabase Realtime settings. If realtime.send is unavailable the trigger skips
  the broadcast and the page keeps polling; order updates never fail because of it.
*/

CREATE OR REPLACE FUNCTION public.broadcast_order_tracking_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
BEGIN
  IF NEW.order_status IS DISTINCT FROM OLD.order_status
     OR NEW.payment_status IS DISTINCT FROM OLD.payment_status THEN
    BEGIN
      PERFORM realtime.send(
        jsonb_build_object(
          'orderRef', NEW.order_ref,
          'orderStatus', NEW.order_status,
          'paymentStatus', NEW.payment_status
        ),
        'order_status_changed',
        'order-tracking:' || encode(digest(NEW.tracking_token::text, 'sha256'), 'hex'),
        false
      );
    EXCEPTION WHEN OTHERS THEN
      -- Live tracking is best effort; the customer page falls back to polling.
      RAISE WARNING 'order tracking broadcast skipped for %: %', NEW.order_ref, SQLERRM;
    END;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.broadcast_order_tracking_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS orders_broadcast_tracking_change ON public.orders;
CREATE TRIGGER orders_broadcast_tracking_change
  AFTER UPDATE OF order_status, payment_status ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.broadcast_order_tracking_change();

-- DOWN (manual rollback)
-- DROP TRIGGER IF EXISTS orders_broadcast_tracking_change ON public.orders;
-- DROP FUNCTION IF EXISTS public.broadcast_order_tracking_change();
