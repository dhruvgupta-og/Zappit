// Run: npm test   (node:test via tsx; not part of the Worker bundle)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveRange, istDayStart, storeMetrics, riderMetrics, adminMetrics, OrderRow } from './metrics';

// 15 Dec 2026, 4:10 PM IST = 10:40 UTC (a Tuesday)
const NOW = new Date('2026-12-15T10:40:00Z');
const ist = (s: string) => new Date(s + '+05:30');

let n = 0;
function order(p: Partial<OrderRow> & { meta?: Record<string, any> } = {}): OrderRow {
  const { meta, ...rest } = p;
  return {
    id: `o${++n}`,
    userId: 'u1',
    storeId: 's1',
    collegeId: 'c1',
    items: JSON.stringify([{ name: 'Masala dosa', price: 60, qty: 2 }, { name: 'Coffee', price: 30, qty: 1 }]),
    totalAmount: 160, // 150 food + 15 fees - 5 discount
    discountAmount: 5,
    deliveryFee: 15,
    paymentStatus: 'paid',
    orderStatus: 'delivered',
    additionalNote: meta ? JSON.stringify({ note: '', ...meta }) : null,
    rating: null,
    createdAt: ist('2026-12-15T13:00:00'),
    ...rest,
  };
}

test('IST day boundaries, not UTC', () => {
  // 00:30 IST on 15 Dec is still 14 Dec in UTC
  assert.equal(istDayStart(NOW).toISOString(), '2026-12-14T18:30:00.000Z');
  const today = resolveRange('today', NOW);
  assert.equal(today.start!.toISOString(), '2026-12-14T18:30:00.000Z');
  const week = resolveRange('week', NOW);
  assert.equal(week.start!.toISOString(), '2026-12-13T18:30:00.000Z'); // Monday 14 Dec, 00:00 IST
  const lastMonth = resolveRange('last_month', NOW);
  assert.equal(lastMonth.start!.toISOString(), '2026-10-31T18:30:00.000Z');
  assert.equal(lastMonth.end!.toISOString(), '2026-11-30T18:30:00.000Z');
});

test('store earnings use item subtotal and skip unpaid and cancelled orders', () => {
  const orders = [
    order({ createdAt: ist('2026-12-15T00:20:00') }), // just after IST midnight: today
    order({ createdAt: ist('2026-12-14T23:50:00') }), // yesterday in IST
    order({ paymentStatus: 'pending', orderStatus: 'pending' }),
    order({ orderStatus: 'cancelled' }),
    order({ orderStatus: 'preparing' }),
  ];
  const m = storeMetrics(orders, resolveRange('today', NOW), NOW);
  assert.equal(m.orders, 2);
  assert.equal(m.earnings, 300);
  assert.equal(m.avgTicket, 150);
  assert.equal(m.delivered, 1);
  assert.equal(m.cancelled, 1);
  assert.equal(m.cancelRate, 33.3);
  assert.equal(m.live.preparing, 1);
  assert.equal(m.topDishes[0].name, 'Masala dosa');
  assert.equal(m.topDishes[0].qty, 4);
  assert.equal(m.last7Days.length, 7);
  assert.equal(m.last7Days[6].value, 300);
  assert.equal(m.last7Days[5].value, 150);
});

test('prep time averages only orders with both timestamps', () => {
  const orders = [
    order({ meta: { accepted_at: '2026-12-15T07:00:00Z', ready_at: '2026-12-15T07:08:00Z' } }),
    order({ meta: { accepted_at: '2026-12-15T07:00:00Z', ready_at: '2026-12-15T07:12:00Z' } }),
    order({ meta: { accepted_at: '2026-12-15T07:00:00Z' } }),
  ];
  const m = storeMetrics(orders, resolveRange('all', NOW), NOW);
  assert.equal(m.avgPrepMins, 10);
});

test('rider sees only their own trips, dated by delivery time', () => {
  const orders = [
    order({ meta: { picked_up_by: 'r1', delivered_by: 'r1', picked_up_at: '2026-12-15T07:00:00Z', delivered_at: '2026-12-15T07:06:00Z' } }),
    order({ meta: { picked_up_by: 'r1', delivered_by: 'store', picked_up_at: '2026-12-15T07:00:00Z', delivered_at: '2026-12-15T07:10:00Z' } }),
    order({ meta: { picked_up_by: 'r2', delivered_by: 'r2', delivered_at: '2026-12-15T07:10:00Z' } }),
    order({ meta: { picked_up_by: 'r1', delivered_by: 'r1', delivered_at: '2026-12-13T07:10:00Z' } }), // 2 days ago
    order({ orderStatus: 'picked_up', meta: { picked_up_by: 'r1' } }),
    order({ orderStatus: 'ready' }),
  ];
  const m = riderMetrics(orders, 'r1', resolveRange('today', NOW), 10);
  assert.equal(m.trips, 2);
  assert.equal(m.payout, 20);
  assert.equal(m.avgRideMins, 8);
  assert.equal(m.activeTrips, 1);
  assert.equal(m.readyForPickup, 1);
  assert.equal(riderMetrics(orders, 'r1', resolveRange('all', NOW), 10).trips, 3);
});

test('admin totals and cancellation rate exclude unpaid checkouts', () => {
  const orders = [
    order({ userId: 'u1' }),
    order({ userId: 'u1', couponApplied: 'X' }),
    order({ userId: 'u2', orderStatus: 'cancelled' }),
    order({ userId: 'u3', paymentStatus: 'failed', orderStatus: 'cancelled' }),
    order({ userId: 'u3', paymentStatus: 'pending', orderStatus: 'pending' }),
  ];
  const users = [
    { id: 'u1', role: 'user', createdAt: ist('2026-12-01T10:00:00') },
    { id: 'u2', role: 'user', createdAt: ist('2026-12-15T09:00:00') },
    { id: 'u3', role: 'user', createdAt: ist('2026-12-15T09:00:00') },
    { id: 'a', role: 'admin', createdAt: ist('2026-12-01T10:00:00') },
  ];
  const m = adminMetrics(orders, users, [{ id: 's1', name: 'Main', isOpen: true }], resolveRange('today', NOW), {
    payoutPerDelivery: 10, riderIds: new Set(), now: NOW,
  });
  assert.equal(m.orders.placed, 3);
  assert.equal(m.orders.valid, 2);
  assert.equal(m.orders.cancelled, 1);
  assert.equal(m.orders.cancelRate, 33.3);
  assert.equal(m.orders.unpaidCheckouts, 2);
  assert.equal(m.orders.couponOrders, 1);
  assert.equal(m.finance.gmv, 320);
  assert.equal(m.finance.foodValue, 300);
  assert.equal(m.finance.feesCollected, 30);
  assert.equal(m.finance.discounts, 10);
  assert.equal(m.finance.riderPayouts, 20); // two legacy deliveries without a recorded rider
  assert.equal(m.finance.netContribution, 0);
  assert.equal(m.orders.avgOrderValue, 160);
  assert.equal(m.orders.avgItemsPerOrder, 3);
  assert.equal(m.customers.registered, 3);
  assert.equal(m.customers.newSignups, 2);
  assert.equal(m.customers.buyers, 1);
  assert.equal(m.customers.repeatBuyers, 1);
  assert.equal(m.customers.repeatRate, 100);
  assert.equal(m.orders.peakHour, 13);
  assert.equal(m.stores.list[0].sales, 300);
});

test('store statement: delivered is payable, cancelled and in-progress are not, IST days', async () => {
  const { resolveStatementSpan, storeStatement } = await import('./metrics');
  const span = resolveStatementSpan('2026-12-14', '2026-12-15', NOW)!;
  assert.equal(span.start.toISOString(), '2026-12-13T18:30:00.000Z');
  assert.equal(span.end.toISOString(), '2026-12-15T18:30:00.000Z');
  const rows = [
    order({ createdAt: ist('2026-12-15T00:10:00') }),                                // 15 Dec IST (14 Dec UTC) payable 150
    order({ createdAt: ist('2026-12-14T12:00:00') }),                                // 14 Dec payable 150
    order({ createdAt: ist('2026-12-15T12:00:00'), orderStatus: 'preparing' }),      // in progress
    order({ createdAt: ist('2026-12-15T12:30:00'), orderStatus: 'cancelled' }),      // cancelled
    order({ createdAt: ist('2026-12-15T12:40:00'), paymentStatus: 'pending', orderStatus: 'pending' }), // unpaid: ignored
    order({ createdAt: ist('2026-12-13T23:50:00') }),                                // before span
  ];
  const st = storeStatement(rows, span);
  assert.equal(st.totals.payable, 300);
  assert.equal(st.totals.payableOrders, 2);
  assert.equal(st.totals.inProgress, 150);
  assert.equal(st.totals.cancelledOrders, 1);
  assert.equal(st.totals.orders, 4);
  assert.deepEqual(st.days.map((d) => [d.date, d.payable]), [['2026-12-15', 150], ['2026-12-14', 150]]);
  assert.equal(resolveStatementSpan('2026-01-01', '2026-12-31', NOW), null);
});
