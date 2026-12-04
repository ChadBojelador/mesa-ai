// Same check as isRealtimeConfigured() in shared/realtime/supabaseRealtime.js.
// It is repeated here so customer phones only download supabase-js when
// Realtime is configured and an order is being tracked.
const REALTIME_CONFIGURED = Boolean(
  import.meta.env.VITE_SUPABASE_URL &&
    (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY)
)

/**
 * Listen for status broadcasts on one order's tracking topic. The topic comes
 * from GET /api/orders/:orderRef (realtimeTopic) and is sent by a Postgres
 * trigger. Events are only a signal: the caller refetches the order.
 *
 * supabase-js is loaded on first use. Returns an unsubscribe function, or null
 * when realtime is not configured.
 */
export function subscribeToOrderTracking(topic, { onChange, onStatus }) {
  if (!REALTIME_CONFIGURED || !topic) return null

  let closed = false
  let removeChannel = null

  import('../../shared/realtime/supabaseRealtime.js')
    .then(({ getRealtimeClient }) => {
      const client = getRealtimeClient()
      if (closed || !client) return
      const channel = client
        .channel(topic, { config: { private: false } })
        .on('broadcast', { event: 'order_status_changed' }, () => onChange())
        .subscribe((channelStatus) => {
          if (closed) return
          if (channelStatus === 'SUBSCRIBED') onStatus('live')
          else if (channelStatus === 'CHANNEL_ERROR' || channelStatus === 'TIMED_OUT' || channelStatus === 'CLOSED') {
            onStatus('polling')
          }
        })
      removeChannel = () => client.removeChannel(channel)
    })
    // If the chunk fails to load (flaky mobile data), polling carries on.
    .catch(() => {
      if (!closed) onStatus('polling')
    })

  return () => {
    closed = true
    removeChannel?.()
  }
}
