// Metrics for the admin, store and delivery dashboards.
//
// Every number is computed here, on the server, from all matching orders. The apps
// only display it. Rules used everywhere:
// - Days, weeks and months follow India time (IST, UTC+5:30), not the server's UTC clock.
// - A "valid" order is one the customer paid for and that was not cancelled.
// - Unpaid checkouts (payment pending or failed) are never counted as orders.
// - Store earnings are the item subtotal (price x qty). Fees go to Zappit, and coupon
//   discounts are paid by Zappit, so neither changes what the store earns.
// - Durations come from the status timestamps saved on each order; orders without the
//   timestamps are left out of averages instead of being guessed.

import { parseNoteMetadata } from './orderMeta';

export const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export type RangeKey =
  | 'today' | 'yesterday'
  | 'week' | 'this_week' | 'last_week'
  | 'month' | 'this_month' | 'last_month'
  | '7d' | '30d' | 'all';

export interface Range { start: Date | null; end: Date | null; key: RangeKey }

/** Midnight IST of the IST calendar day containing `d`, as a UTC instant. */
export function istDayStart(d: Date): Date {
  const ist = d.getTime() + IST_OFFSET_MS;
  return new Date(Math.floor(ist / DAY_MS) * DAY_MS - IST_OFFSET_MS);
}

/** IST weekday (0 = Sunday) and hour (0-23) for an instant. */
export function istParts(d: Date): { weekday: number; hour: number; dateKey: string } {
  const ist = new Date(d.getTime() + IST_OFFSET_MS);
  return {
    weekday: ist.getUTCDay(),
    hour: ist.getUTCHours(),
    dateKey: ist.toISOString().slice(0, 10),
  };
}

export function resolveRange(raw: string | undefined | null, now: Date = new Date()): Range {
  const key = (raw || 'all') as RangeKey;
  const today = istDayStart(now);
  const weekday = istParts(now).weekday; // 0 = Sunday
  const mondayOffset = weekday === 0 ? 6 : weekday - 1;
  const thisWeek = new Date(today.getTime() - mondayOffset * DAY_MS);
  const istNow = new Date(now.getTime() + IST_OFFSET_MS);
  const monthStart = (y: number, m: number) => new Date(Date.UTC(y, m, 1) - IST_OFFSET_MS);
  const y = istNow.getUTCFullYear();
  const m = istNow.getUTCMonth();

  switch (key) {
    case 'today': return { key, start: today, end: now };
    case 'yesterday': return { key, start: new Date(today.getTime() - DAY_MS), end: today };
    case 'week':
    case 'this_week': return { key, start: thisWeek, end: now };
    case 'last_week': return { key, start: new Date(thisWeek.getTime() - 7 * DAY_MS), end: thisWeek };
    case 'month':
    case 'this_month': return { key, start: monthStart(y, m), end: now };
    case 'last_month': return { key, start: monthStart(y, m - 1), end: monthStart(y, m) };
    case '7d': return { key, start: new Date(today.getTime() - 6 * DAY_MS), end: now };
    case '30d': return { key, start: new Date(today.getTime() - 29 * DAY_MS), end: now };
    default: return { key: 'all', start: null, end: null };
  }
}

/** start inclusive, end exclusive (end = now is effectively inclusive). */
export function inRange(d: Date | null, r: Range): boolean {
  if (!d) return false;
  if (r.start && d < r.start) return false;
  if (r.end && d > r.end) return false;
  return true;
}

export interface OrderRow {
  id: string;
  userId: string;
  storeId: string;
  storeName?: string | null;
  collegeId: string;
  items: string;
  totalAmount: number;
  discountAmount: number;
  deliveryFee: number;
  couponApplied?: string | null;
  paymentStatus: string;
  orderStatus: string;
  additionalNote?: string | null;
  rating?: number | null;
  createdAt: Date;
}

const PAID = new Set(['paid', 'completed']);
export const isPaid = (o: OrderRow) => PAID.has(o.paymentStatus);
export const isValid = (o: OrderRow) => isPaid(o) && o.orderStatus !== 'cancelled' && o.orderStatus !== 'pending';
export const isDelivered = (o: OrderRow) => isPaid(o) && (o.orderStatus === 'delivered' || o.orderStatus === 'completed');

export interface ParsedItem { name: string; price: number; qty: number }

export function parseItems(o: OrderRow): ParsedItem[] {
  try {
    const list = JSON.parse(o.items || '[]');
    if (!Array.isArray(list)) return [];
    return list.map((it: any) => ({
      name: String(it.name || 'Item'),
      price: Number(it.price) || 0,
      qty: Number(it.qty ?? it.quantity ?? 1) || 1,
    }));
  } catch {
    return [];
  }
}

/** What the store earns for an order: the food itself, before fees and coupons. */
export function itemSubtotal(o: OrderRow): number {
  return parseItems(o).reduce((s, it) => s + it.price * it.qty, 0);
}

export function itemCount(o: OrderRow): number {
  return parseItems(o).reduce((s, it) => s + it.qty, 0);
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const avgRounded = (xs: number[]) => {
  const a = avg(xs);
  return a === null ? null : Math.round(a * 10) / 10;
};

function minutesBetween(from: string | Date | null, to: string | Date | null): number | null {
  if (!from || !to) return null;
  const a = new Date(from).getTime();
  const b = new Date(to).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return null;
  const mins = (b - a) / 60000;
  // Ignore obviously broken records (over 6 hours) so one bad row cannot skew the average
  return mins > 360 ? null : mins;
}

/** Durations in minutes, for orders that have the needed timestamps. */
export function timings(o: OrderRow) {
  const m = parseNoteMetadata(o.additionalNote);
  return {
    meta: m,
    prepMins: minutesBetween(m.accepted_at, m.ready_at),
    acceptMins: minutesBetween(o.createdAt, m.accepted_at),
    rideMins: minutesBetween(m.picked_up_at, m.delivered_at),
    totalMins: minutesBetween(o.createdAt, m.delivered_at),
  };
}

/** Totals per IST day for the last `days` days, oldest first. */
export function dailySeries(orders: OrderRow[], days: number, value: (o: OrderRow) => number, now = new Date()) {
  const today = istDayStart(now);
  const buckets: { date: string; weekday: number; value: number; orders: number }[] = [];
  const index: Record<string, number> = {};
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today.getTime() - i * DAY_MS);
    const p = istParts(d);
    index[p.dateKey] = buckets.length;
    buckets.push({ date: p.dateKey, weekday: p.weekday, value: 0, orders: 0 });
  }
  for (const o of orders) {
    const k = istParts(o.createdAt).dateKey;
    const i = index[k];
    if (i !== undefined) {
      buckets[i].value = round2(buckets[i].value + value(o));
      buckets[i].orders += 1;
    }
  }
  return buckets;
}

function topDishes(orders: OrderRow[], limit = 5) {
  const map: Record<string, { name: string; qty: number; revenue: number }> = {};
  for (const o of orders) {
    for (const it of parseItems(o)) {
      const k = it.name.trim().toLowerCase();
      if (!map[k]) map[k] = { name: it.name, qty: 0, revenue: 0 };
      map[k].qty += it.qty;
      map[k].revenue = round2(map[k].revenue + it.price * it.qty);
    }
  }
  return Object.values(map).sort((a, b) => b.qty - a.qty || b.revenue - a.revenue).slice(0, limit);
}

// ─────────────────────────── Store partner ───────────────────────────

export function storeMetrics(allStoreOrders: OrderRow[], range: Range, now = new Date()) {
  const inR = allStoreOrders.filter((o) => inRange(o.createdAt, range));
  const valid = inR.filter(isValid);
  const delivered = valid.filter(isDelivered);
  const cancelledAfterPay = inR.filter((o) => isPaid(o) && o.orderStatus === 'cancelled');
  const earnings = round2(valid.reduce((s, o) => s + itemSubtotal(o), 0));
  const prep = valid.map((o) => timings(o).prepMins).filter((x): x is number => x !== null);
  const accept = valid.map((o) => timings(o).acceptMins).filter((x): x is number => x !== null);
  const rated = inR.filter((o) => isPaid(o) && typeof o.rating === 'number' && o.rating > 0);

  // Live queue is "right now", whatever range is picked
  const live = allStoreOrders.filter(isPaid);
  return {
    range: range.key,
    orders: valid.length,
    earnings,
    avgTicket: valid.length ? Math.round(earnings / valid.length) : 0,
    delivered: delivered.length,
    cancelled: cancelledAfterPay.length,
    cancelRate: pct(cancelledAfterPay.length, valid.length + cancelledAfterPay.length),
    itemsSold: valid.reduce((s, o) => s + itemCount(o), 0),
    avgPrepMins: avgRounded(prep),
    avgAcceptMins: avgRounded(accept),
    rating: avgRounded(rated.map((o) => o.rating as number)),
    ratingCount: rated.length,
    topDishes: topDishes(valid),
    live: {
      new: live.filter((o) => o.orderStatus === 'confirmed').length,
      preparing: live.filter((o) => o.orderStatus === 'preparing').length,
      ready: live.filter((o) => o.orderStatus === 'ready').length,
    },
    last7Days: dailySeries(allStoreOrders.filter(isValid), 7, itemSubtotal, now),
  };
}

// ─────────────────────────── Delivery partner ───────────────────────────

export function tripRider(o: OrderRow): string | null {
  const m = parseNoteMetadata(o.additionalNote);
  return m.picked_up_by || m.delivered_by || null;
}

export function riderMetrics(collegeOrders: OrderRow[], riderUid: string, range: Range, payoutPerDelivery: number) {
  // A trip belongs to the rider who picked it up; if no rider pickup was recorded, to
  // whoever confirmed the delivery PIN. Trips are dated by when they were delivered.
  const mine = collegeOrders.filter((o) => isDelivered(o) && tripRider(o) === riderUid);
  const deliveredAt = (o: OrderRow) => {
    const m = parseNoteMetadata(o.additionalNote);
    return m.delivered_at ? new Date(m.delivered_at) : null;
  };
  const trips = mine.filter((o) => inRange(deliveredAt(o), range));
  const ride = trips.map((o) => timings(o).rideMins).filter((x): x is number => x !== null);
  const total = trips.map((o) => timings(o).totalMins).filter((x): x is number => x !== null);

  const live = collegeOrders.filter((o) => isPaid(o));
  const activeMine = live.filter((o) => {
    const m = parseNoteMetadata(o.additionalNote);
    return (o.orderStatus === 'picked_up' || o.orderStatus === 'out_for_delivery') && m.picked_up_by === riderUid;
  });
  return {
    range: range.key,
    trips: trips.length,
    payout: trips.length * payoutPerDelivery,
    payoutPerDelivery,
    avgRideMins: avgRounded(ride),
    avgTotalMins: avgRounded(total),
    activeTrips: activeMine.length,
    readyForPickup: live.filter((o) => o.orderStatus === 'ready' || (o.orderStatus === 'out_for_delivery' && !parseNoteMetadata(o.additionalNote).picked_up_by)).length,
  };
}

// ─────────────────────────── Admin ───────────────────────────

export interface UserRow { id: string; role: string; createdAt: Date }
export interface StoreRow { id: string; name: string; isOpen: boolean }

export function adminMetrics(
  allOrders: OrderRow[],
  users: UserRow[],
  stores: StoreRow[],
  range: Range,
  opts: { storeId?: string | null; payoutPerDelivery: number; riderIds: Set<string>; now?: Date },
) {
  const now = opts.now || new Date();
  const scopedAll = opts.storeId && opts.storeId !== 'all'
    ? allOrders.filter((o) => o.storeId === opts.storeId)
    : allOrders;
  const inR = scopedAll.filter((o) => inRange(o.createdAt, range));

  const paid = inR.filter(isPaid);
  const valid = paid.filter(isValid);
  const delivered = valid.filter(isDelivered);
  const cancelled = paid.filter((o) => o.orderStatus === 'cancelled');
  const unpaid = inR.filter((o) => !isPaid(o) && o.paymentStatus !== 'refunded');
  const refunded = inR.filter((o) => o.paymentStatus === 'refunded');

  const gmv = round2(valid.reduce((s, o) => s + o.totalAmount, 0));
  const foodValue = round2(valid.reduce((s, o) => s + itemSubtotal(o), 0));
  const feesCollected = round2(valid.reduce((s, o) => s + (o.deliveryFee || 0), 0));
  const discounts = round2(valid.reduce((s, o) => s + (o.discountAmount || 0), 0));
  // Rider payouts: deliveries made by a delivery partner. Orders from before riders were
  // recorded on the order (no tripRider) are counted as rider trips, as the app did before.
  const riderTrips = delivered.filter((o) => {
    const r = tripRider(o);
    return r === null || opts.riderIds.has(r);
  }).length;
  const riderPayouts = riderTrips * opts.payoutPerDelivery;
  const items = valid.reduce((s, o) => s + itemCount(o), 0);

  const t = valid.map(timings);
  const nums = (k: 'prepMins' | 'acceptMins' | 'rideMins' | 'totalMins') =>
    t.map((x) => x[k]).filter((x): x is number => x !== null);

  const weekdayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const ordersByWeekday: Record<string, number> = { Mon: 0, Tue: 0, Wed: 0, Thu: 0, Fri: 0, Sat: 0, Sun: 0 };
  const ordersByHour = new Array(24).fill(0) as number[];
  for (const o of valid) {
    const p = istParts(o.createdAt);
    ordersByWeekday[weekdayNames[p.weekday]] += 1;
    ordersByHour[p.hour] += 1;
  }
  const peakHour = ordersByHour.some((n) => n > 0) ? ordersByHour.indexOf(Math.max(...ordersByHour)) : null;

  // Customers in the selected range
  const perUser: Record<string, number> = {};
  for (const o of valid) perUser[o.userId] = (perUser[o.userId] || 0) + 1;
  const buyers = Object.keys(perUser).length;
  const repeatBuyers = Object.values(perUser).filter((n) => n > 1).length;

  // Active buyers are always measured back from now, over all valid orders
  const allValid = scopedAll.filter(isValid);
  const activeSince = (ms: number) => new Set(allValid.filter((o) => o.createdAt.getTime() >= now.getTime() - ms).map((o) => o.userId)).size;
  const customers = users.filter((u) => (u.role || 'user') === 'user');
  const firstOrderAt: Record<string, number> = {};
  for (const o of allValid) {
    const ts = o.createdAt.getTime();
    if (firstOrderAt[o.userId] === undefined || ts < firstOrderAt[o.userId]) firstOrderAt[o.userId] = ts;
  }
  const newBuyers = Object.values(firstOrderAt).filter((ts) => inRange(new Date(ts), range)).length;

  const rated = paid.filter((o) => typeof o.rating === 'number' && (o.rating as number) > 0);

  const storeStats = stores.map((st) => {
    const sValid = valid.filter((o) => o.storeId === st.id);
    const sCancelled = cancelled.filter((o) => o.storeId === st.id);
    const sRated = rated.filter((o) => o.storeId === st.id);
    const sales = round2(sValid.reduce((s, o) => s + itemSubtotal(o), 0));
    return {
      id: st.id,
      name: st.name,
      isOpen: st.isOpen,
      orders: sValid.length,
      delivered: sValid.filter(isDelivered).length,
      cancelled: sCancelled.length,
      sales,
      avgTicket: sValid.length ? Math.round(sales / sValid.length) : 0,
      avgPrepMins: avgRounded(sValid.map((o) => timings(o).prepMins).filter((x): x is number => x !== null)),
      rating: avgRounded(sRated.map((o) => o.rating as number)),
    };
  }).sort((a, b) => b.sales - a.sales);

  const livePaid = scopedAll.filter(isPaid);
  return {
    range: range.key,
    timezone: 'Asia/Kolkata',
    orders: {
      placed: paid.length,
      valid: valid.length,
      delivered: delivered.length,
      cancelled: cancelled.length,
      cancelRate: pct(cancelled.length, paid.length),
      unpaidCheckouts: unpaid.length,
      refunded: refunded.length,
      avgOrderValue: valid.length ? Math.round(gmv / valid.length) : 0,
      avgItemsPerOrder: valid.length ? Math.round((items / valid.length) * 10) / 10 : 0,
      couponOrders: valid.filter((o) => !!o.couponApplied).length,
      ordersByWeekday,
      ordersByHour,
      peakHour,
    },
    finance: {
      gmv,
      foodValue,
      feesCollected,
      discounts,
      riderPayouts,
      riderTrips,
      // What Zappit keeps: fees, minus coupon discounts it funds, minus rider payouts
      netContribution: round2(feesCollected - discounts - riderPayouts),
    },
    timing: {
      avgAcceptMins: avgRounded(nums('acceptMins')),
      avgPrepMins: avgRounded(nums('prepMins')),
      avgRideMins: avgRounded(nums('rideMins')),
      avgDeliveryMins: avgRounded(nums('totalMins')),
      timedOrders: nums('totalMins').length,
    },
    customers: {
      registered: customers.length,
      newSignups: customers.filter((u) => inRange(u.createdAt, range)).length,
      buyers,
      newBuyers,
      repeatBuyers,
      repeatRate: pct(repeatBuyers, buyers),
      active1d: activeSince(DAY_MS),
      active7d: activeSince(7 * DAY_MS),
      active30d: activeSince(30 * DAY_MS),
      signupToOrderRate: pct(Object.keys(firstOrderAt).length, customers.length),
    },
    ratings: {
      average: avgRounded(rated.map((o) => o.rating as number)),
      count: rated.length,
    },
    stores: {
      total: stores.length,
      open: stores.filter((s) => s.isOpen).length,
      list: storeStats,
    },
    live: {
      awaitingAcceptance: livePaid.filter((o) => o.orderStatus === 'confirmed').length,
      preparing: livePaid.filter((o) => o.orderStatus === 'preparing').length,
      ready: livePaid.filter((o) => o.orderStatus === 'ready').length,
      outForDelivery: livePaid.filter((o) => o.orderStatus === 'out_for_delivery' || o.orderStatus === 'picked_up').length,
    },
    last7Days: dailySeries(allValid, 7, (o) => o.totalAmount, now),
  };
}

// ── Store payout statement ────────────────────────────────────────────────
// What Zappit owes a store for a span of IST days. Rules:
// - Payable: paid orders that were delivered. Amount = food value (item subtotal).
// - In progress: paid orders still being made or on the way. Shown, not yet payable.
// - Cancelled after payment: refunded to the student, so never payable.
// - Orders are dated by when they were placed (IST).

export interface StatementSpan { from: string; to: string; start: Date; end: Date }

/** Parse YYYY-MM-DD IST dates; defaults to today. Caps the span at 62 days. */
export function resolveStatementSpan(fromRaw?: string | null, toRaw?: string | null, now = new Date()): StatementSpan | null {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const todayKey = istParts(now).dateKey;
  const from = fromRaw && re.test(fromRaw) ? fromRaw : todayKey;
  const to = toRaw && re.test(toRaw) ? toRaw : from;
  const start = new Date(Date.parse(`${from}T00:00:00Z`) - IST_OFFSET_MS);
  const end = new Date(Date.parse(`${to}T00:00:00Z`) - IST_OFFSET_MS + DAY_MS);
  if (isNaN(start.getTime()) || isNaN(end.getTime()) || end <= start) return null;
  if (end.getTime() - start.getTime() > 62 * DAY_MS) return null;
  return { from, to, start, end };
}

export function storeStatement(storeOrders: OrderRow[], span: StatementSpan) {
  const inSpan = storeOrders.filter((o) => isPaid(o) && o.createdAt >= span.start && o.createdAt < span.end);
  const kind = (o: OrderRow) =>
    o.orderStatus === 'cancelled' ? 'cancelled'
      : isDelivered(o) ? 'payable'
      : 'in_progress';

  const days: Record<string, {
    date: string; orders: number; payableOrders: number; payable: number; itemsSold: number;
    inProgressOrders: number; inProgress: number; cancelledOrders: number; cancelledValue: number;
  }> = {};
  for (let t = span.start.getTime(); t < span.end.getTime(); t += DAY_MS) {
    const key = istParts(new Date(t)).dateKey;
    days[key] = { date: key, orders: 0, payableOrders: 0, payable: 0, itemsSold: 0, inProgressOrders: 0, inProgress: 0, cancelledOrders: 0, cancelledValue: 0 };
  }

  const lines = inSpan
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    .map((o) => {
      const value = round2(itemSubtotal(o));
      const k = kind(o);
      const d = days[istParts(o.createdAt).dateKey];
      if (d) {
        d.orders += 1;
        if (k === 'payable') { d.payableOrders += 1; d.payable = round2(d.payable + value); d.itemsSold += itemCount(o); }
        else if (k === 'in_progress') { d.inProgressOrders += 1; d.inProgress = round2(d.inProgress + value); }
        else { d.cancelledOrders += 1; d.cancelledValue = round2(d.cancelledValue + value); }
      }
      const ist = new Date(o.createdAt.getTime() + IST_OFFSET_MS).toISOString();
      return {
        id: o.id,
        placedAt: `${ist.slice(0, 10)} ${ist.slice(11, 16)}`,
        status: o.orderStatus,
        kind: k,
        items: parseItems(o).map((it) => `${it.qty}x ${it.name}`).join(', '),
        foodValue: value,
      };
    });

  const dayList = Object.values(days).reverse(); // newest first
  const sum = (f: (d: typeof dayList[number]) => number) => round2(dayList.reduce((s, d) => s + f(d), 0));
  return {
    from: span.from,
    to: span.to,
    timezone: 'Asia/Kolkata',
    totals: {
      orders: sum((d) => d.orders),
      payableOrders: sum((d) => d.payableOrders),
      payable: sum((d) => d.payable),
      itemsSold: sum((d) => d.itemsSold),
      inProgressOrders: sum((d) => d.inProgressOrders),
      inProgress: sum((d) => d.inProgress),
      cancelledOrders: sum((d) => d.cancelledOrders),
      cancelledValue: sum((d) => d.cancelledValue),
    },
    days: dayList,
    orders: lines,
  };
}
