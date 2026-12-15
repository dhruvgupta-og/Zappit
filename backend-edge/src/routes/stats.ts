import { Hono } from 'hono';
import { getPrisma } from '../db';
import { AuthUser } from '../auth';
import { resolveRange, storeMetrics, riderMetrics } from '../metrics';

type Bindings = { DB: D1Database };

const stats = new Hono<{ Bindings: Bindings; Variables: { user: AuthUser } }>();

export const ORDER_METRIC_FIELDS = {
  id: true,
  userId: true,
  storeId: true,
  storeName: true,
  collegeId: true,
  items: true,
  totalAmount: true,
  discountAmount: true,
  deliveryFee: true,
  couponApplied: true,
  paymentStatus: true,
  orderStatus: true,
  additionalNote: true,
  rating: true,
  createdAt: true,
} as const;

/** Rider payout per delivered trip, in rupees. Set by admins as Config "rider_payout" = {"amount": 10}. */
export async function getRiderPayout(prisma: ReturnType<typeof getPrisma>): Promise<number> {
  try {
    const row = await prisma.config.findUnique({ where: { key: 'rider_payout' } });
    const amount = row ? Number(JSON.parse(row.value)?.amount) : NaN;
    return Number.isFinite(amount) && amount >= 0 ? amount : 10;
  } catch {
    return 10;
  }
}

// GET /api/stats/store?range=today|week|month|all  (store owners: their store; admins: ?storeId=)
stats.get('/store', async (c) => {
  try {
    const user = c.get('user');
    const storeId = user.role === 'admin' ? c.req.query('storeId') : user.staff_store_id;
    if (!['store_owner', 'admin'].includes(user.role)) return c.json({ success: false, error: 'Forbidden' }, 403);
    if (!storeId || storeId === 'UNASSIGNED_STORE') return c.json({ success: false, error: 'No store assigned' }, 400);

    const prisma = getPrisma(c.env.DB);
    const orders = await prisma.order.findMany({ where: { storeId }, select: ORDER_METRIC_FIELDS });
    const range = resolveRange(c.req.query('range'));
    return c.json({ success: true, ...storeMetrics(orders, range) });
  } catch (err: any) {
    return c.json({ success: false, error: err.message }, 500);
  }
});

// GET /api/stats/delivery?range=today|week|month|all  (the signed-in rider's own trips)
stats.get('/delivery', async (c) => {
  try {
    const user = c.get('user');
    if (!['delivery', 'admin'].includes(user.role)) return c.json({ success: false, error: 'Forbidden' }, 403);
    const collegeId = user.role === 'admin' ? c.req.query('collegeId') : user.staff_college_id;
    const riderUid = user.role === 'admin' ? (c.req.query('riderId') || user.uid) : user.uid;
    if (!collegeId || collegeId === 'UNASSIGNED_COLLEGE') return c.json({ success: false, error: 'No college assigned' }, 400);

    const prisma = getPrisma(c.env.DB);
    const [orders, payout] = await Promise.all([
      prisma.order.findMany({
        where: { collegeId, paymentStatus: { in: ['paid', 'completed'] } },
        select: ORDER_METRIC_FIELDS,
      }),
      getRiderPayout(prisma),
    ]);
    const range = resolveRange(c.req.query('range'));
    return c.json({ success: true, ...riderMetrics(orders, riderUid, range, payout) });
  } catch (err: any) {
    return c.json({ success: false, error: err.message }, 500);
  }
});

export default stats;
