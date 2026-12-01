import { Router } from 'express';
import { getSettings, listOrders, one, q } from '../db.js';
import { ah, requireAuth } from '../middleware/auth.js';

/**
 * Change feed that replaces websockets on serverless hosting.
 * Clients poll with the `now` from their previous response and get every order changed since then:
 * customers see their own orders, kitchen and admin see all.
 *
 * `active` tells the client how often to poll. On the free plans every poll is a counted request and keeps the
 * database awake, so clients poll quickly only while there is something to watch (see client/src/lib/socket.js).
 */
const router = Router();
const MAX_GAP_MS = 30 * 60_000; // staff poll every 10 min when quiet; keep a margin so no change is skipped
// Statuses that mean "there's work for you" for each staff role.
const KITCHEN_WATCH = ['placed', 'accepted', 'preparing', 'cooked'];
const DELIVERY_WATCH = ['preparing', 'cooked', 'on_the_way', 'ready'];

router.get(
  '/',
  requireAuth,
  ah(async (req, res) => {
    // Small overlap guards against writes that commit while we query; clients de-duplicate.
    const now = new Date();
    const oldest = new Date(now.getTime() - MAX_GAP_MS);
    let since = new Date(String(req.query.since || ''));
    if (Number.isNaN(since.getTime()) || since < oldest) since = oldest;
    const from = new Date(since.getTime() - 3000).toISOString();

    const staff = ['kitchen', 'admin', 'delivery'].includes(req.user.role);
    const watch = { kitchen: KITCHEN_WATCH, delivery: DELIVERY_WATCH, admin: [...KITCHEN_WATCH, ...DELIVERY_WATCH] }[req.user.role];
    const recent = new Date(now.getTime() - 3 * 3600_000).toISOString();
    const [orders, active] = await Promise.all([
      staff
        ? listOrders('o.updated_at > $1', [from], 'o.updated_at ASC')
        : listOrders('o.user_id = $1 AND o.updated_at > $2', [req.user.id, from], 'o.updated_at ASC'),
      staff
        ? // Something for the kitchen to act on (orders long past pickup don't count, so a forgotten one can't keep it busy).
          one('SELECT EXISTS (SELECT 1 FROM orders WHERE status = ANY($1::text[]) AND pickup_time > $2) AS a', [watch, recent])
        : one("SELECT EXISTS (SELECT 1 FROM orders WHERE user_id = $1 AND status NOT IN ('collected','cancelled') AND pickup_time > $2) AS a", [
            req.user.id,
            recent,
          ]),
    ]);

    // Live map for a customer whose order is on its way: where their partner is, where the trip started
    // (the kitchen pin the admin set, or else where the partner's phone was at pickup), and the reception pin if set.
    // Rides along with this poll, so following a delivery costs no extra requests.
    let tracking;
    if (!staff) {
      const rows = await q(
        `SELECT o.id AS order_id, r.lat, r.lng, r.accuracy, r.at, r.start_lat, r.start_lng
         FROM orders o LEFT JOIN rider_locations r ON r.user_id = o.picked_up_by AND r.at > now() - interval '3 minutes'
         WHERE o.user_id = $1 AND o.status = 'on_the_way'`,
        [req.user.id]
      );
      if (rows.length) {
        const { kitchen_location, reception_location } = await getSettings({ places: true });
        tracking = rows.map((r) => ({
          order_id: r.order_id,
          rider: r.lat == null ? null : { lat: r.lat, lng: r.lng, accuracy: r.accuracy, at: new Date(r.at).toISOString() },
          pickup: kitchen_location
            ? { ...kitchen_location, label: 'Kitchen' }
            : r.lat == null || r.start_lat == null
              ? null
              : { lat: r.start_lat, lng: r.start_lng, label: 'Pickup' },
          reception: reception_location,
        }));
      }
    }

    res.set('Cache-Control', 'no-store');
    // Delivery partners get a name and phone for the handover, not the customer's email.
    const out = req.user.role === 'delivery' ? orders.map(({ customer_email, ...o }) => o) : orders;
    res.json({ now: now.toISOString(), orders: out, active: active.a, ...(tracking && { tracking }) });
  })
);

export default router;
