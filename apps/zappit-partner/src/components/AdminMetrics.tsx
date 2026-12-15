import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from './ui/Text';
import { colors } from '../theme/colors';
import { spacing, radius } from '../theme/typography';

// Display pieces for the admin dashboard. All numbers come from GET /api/admin/analytics.

const inr = (n: number | null | undefined) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
const num = (n: number | null | undefined) => (Number(n) || 0).toLocaleString('en-IN');
const mins = (n: number | null | undefined) => (n == null ? '–' : `${n}m`);
const hourLabel = (h: number) => `${h % 12 || 12}${h < 12 ? 'am' : 'pm'}`;

export function Kpi({ label, value, sub, icon, tint = colors.adminAccentText }: {
  label: string; value: string; sub?: string; icon: keyof typeof Ionicons.glyphMap; tint?: string;
}) {
  return (
    <View style={m.kpi}>
      <View style={m.kpiHead}>
        <Ionicons name={icon} size={14} color={tint} />
        <Text style={m.kpiLabel}>{label}</Text>
      </View>
      <Text style={m.kpiValue}>{value}</Text>
      {sub ? <Text style={m.kpiSub}>{sub}</Text> : null}
    </View>
  );
}

export function Section({ title, children, note }: { title: string; children: React.ReactNode; note?: string }) {
  return (
    <View style={m.card}>
      <Text style={m.cardTitle}>{title}</Text>
      {note ? <Text style={m.note}>{note}</Text> : null}
      {children}
    </View>
  );
}

export function Line({ label, value, strong, tint }: { label: string; value: string; strong?: boolean; tint?: string }) {
  return (
    <View style={m.line}>
      <Text style={[m.lineLabel, strong && { color: colors.textMain, fontWeight: '700' }]}>{label}</Text>
      <Text style={[m.lineValue, strong && { fontWeight: '800' }, tint ? { color: tint } : null]}>{value}</Text>
    </View>
  );
}

export function Bars({ data, labels, highlight, format = (v: number) => (v ? String(v) : '') }: {
  data: number[]; labels: string[]; highlight?: number; format?: (v: number) => string;
}) {
  const max = Math.max(1, ...data);
  return (
    <View style={m.bars}>
      {data.map((v, i) => (
        <View key={i} style={m.barCol}>
          <Text style={m.barVal} numberOfLines={1}>{format(v)}</Text>
          <View style={[m.bar, { height: Math.max(3, (v / max) * 76) }, i === highlight && { backgroundColor: colors.adminAccent }]} />
          <Text style={m.barLabel} numberOfLines={1}>{labels[i]}</Text>
        </View>
      ))}
    </View>
  );
}

export function LiveStrip({ live }: { live: any }) {
  const cells = [
    { k: 'awaitingAcceptance', label: 'New', tint: colors.primary },
    { k: 'preparing', label: 'Cooking', tint: colors.adminAccentText },
    { k: 'ready', label: 'Ready', tint: colors.info },
    { k: 'outForDelivery', label: 'On the way', tint: colors.deliveryAccent },
  ];
  return (
    <View style={m.liveRow}>
      {cells.map((c) => (
        <View key={c.k} style={m.liveCell}>
          <Text style={[m.liveNum, { color: c.tint }]}>{live?.[c.k] ?? 0}</Text>
          <Text style={m.liveLabel}>{c.label}</Text>
        </View>
      ))}
    </View>
  );
}

export function OverviewKpis({ a }: { a: any }) {
  const o = a?.orders || {}; const f = a?.finance || {}; const t = a?.timing || {}; const c = a?.customers || {};
  return (
    <View style={m.grid}>
      <Kpi icon="cash-outline" label="GMV" value={inr(f.gmv)} sub={`${num(o.valid)} paid orders`} tint={colors.success} />
      <Kpi icon="wallet-outline" label="Zappit keeps" value={inr(f.netContribution)} sub="fees − coupons − rider pay" tint={colors.primary} />
      <Kpi icon="checkmark-done-outline" label="Delivered" value={num(o.delivered)} sub={`${o.cancelRate ?? 0}% cancelled`} />
      <Kpi icon="timer-outline" label="Order to door" value={mins(t.avgDeliveryMins)} sub={`prep ${mins(t.avgPrepMins)} · ride ${mins(t.avgRideMins)}`} tint={colors.info} />
      <Kpi icon="people-outline" label="Buyers" value={num(c.buyers)} sub={`${num(c.newBuyers)} first-time`} tint={colors.deliveryAccent} />
      <Kpi icon="star-outline" label="Rating" value={a?.ratings?.average != null ? `${a.ratings.average}★` : '–'} sub={`${num(a?.ratings?.count)} ratings`} tint={colors.primary} />
    </View>
  );
}

export function AnalyticsBody({ a, rangeLabel }: { a: any; rangeLabel: string }) {
  if (!a) return null;
  const o = a.orders || {}; const f = a.finance || {}; const t = a.timing || {}; const c = a.customers || {};
  const WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const hours = (o.ordersByHour || []) as number[];
  // Show 8am–midnight, when campus orders happen; earlier hours are folded into the 8am bar's note.
  const hourIdx = Array.from({ length: 16 }, (_, i) => i + 8);
  return (
    <View>
      <Section title="Orders" note={`${rangeLabel} · paid orders only; unpaid checkouts are listed separately`}>
        <Line label="Paid orders" value={num(o.placed)} strong />
        <Line label="Delivered" value={num(o.delivered)} />
        <Line label="Cancelled after payment" value={`${num(o.cancelled)} (${o.cancelRate ?? 0}%)`} tint={(o.cancelRate || 0) > 5 ? colors.errorText : undefined} />
        <Line label="Refunded" value={num(o.refunded)} />
        <Line label="Abandoned checkouts (unpaid)" value={num(o.unpaidCheckouts)} />
        <Line label="Average order value" value={inr(o.avgOrderValue)} />
        <Line label="Items per order" value={String(o.avgItemsPerOrder ?? 0)} />
        <Line label="Orders with a coupon" value={num(o.couponOrders)} />
      </Section>

      <Section title="Money" note="GMV = what customers paid. Store share = food value.">
        <Line label="GMV (customer paid)" value={inr(f.gmv)} strong />
        <Line label="Food value (to stores)" value={inr(f.foodValue)} />
        <Line label="Fees collected" value={inr(f.feesCollected)} />
        <Line label="Coupon discounts" value={`−${inr(f.discounts)}`} tint={colors.errorText} />
        <Line label={`Rider payouts (${num(f.riderTrips)} trips × ₹${a.payoutPerDelivery ?? 0})`} value={`−${inr(f.riderPayouts)}`} tint={colors.errorText} />
        <View style={m.divider} />
        <Line label="Zappit keeps" value={inr(f.netContribution)} strong tint={(f.netContribution || 0) < 0 ? colors.errorText : colors.success} />
      </Section>

      <Section title="Speed" note={`From status times on ${num(t.timedOrders)} delivered orders`}>
        <Line label="Store accepts in" value={mins(t.avgAcceptMins)} />
        <Line label="Kitchen prep" value={mins(t.avgPrepMins)} />
        <Line label="Rider ride" value={mins(t.avgRideMins)} />
        <Line label="Order to door" value={mins(t.avgDeliveryMins)} strong />
      </Section>

      <Section title="Customers">
        <Line label="Registered students" value={num(c.registered)} strong />
        <Line label="New sign-ups" value={num(c.newSignups)} />
        <Line label="Ordered in this period" value={num(c.buyers)} />
        <Line label="First-time buyers" value={num(c.newBuyers)} />
        <Line label="Repeat buyers" value={`${num(c.repeatBuyers)} (${c.repeatRate ?? 0}%)`} />
        <Line label="Active today / 7d / 30d" value={`${num(c.active1d)} / ${num(c.active7d)} / ${num(c.active30d)}`} />
        <Line label="Signed up and ever ordered" value={`${c.signupToOrderRate ?? 0}%`} />
      </Section>

      <Section title="When students order" note={o.peakHour != null ? `Busiest hour: ${hourLabel(o.peakHour)}` : undefined}>
        <Bars data={hourIdx.map((h) => hours[h] || 0)} labels={hourIdx.map((h) => (h % 3 === 0 ? hourLabel(h) : ''))} highlight={o.peakHour != null ? o.peakHour - 8 : undefined} />
        <View style={{ height: spacing.lg }} />
        <Bars data={WD.map((d) => o.ordersByWeekday?.[d] || 0)} labels={WD.map((d) => d.slice(0, 2))} />
      </Section>

      <Section title={`Stores (${a.stores?.open ?? 0} of ${a.stores?.total ?? 0} open now)`}>
        <View style={m.tableHead}>
          <Text style={[m.th, { flex: 1 }]}>Store</Text>
          <Text style={[m.th, m.tdNum]}>Orders</Text>
          <Text style={[m.th, m.tdNum]}>Sales</Text>
          <Text style={[m.th, m.tdNum]}>Prep</Text>
          <Text style={[m.th, m.tdNum]}>Rating</Text>
        </View>
        {(a.stores?.list || []).map((st: any) => (
          <View key={st.id} style={m.tr}>
            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <View style={[m.dot, { backgroundColor: st.isOpen ? colors.success : colors.textSubtle }]} />
              <Text style={m.td} numberOfLines={1}>{st.name}</Text>
            </View>
            <Text style={[m.td, m.tdNum]}>{st.orders}</Text>
            <Text style={[m.td, m.tdNum]}>{inr(st.sales)}</Text>
            <Text style={[m.td, m.tdNum]}>{mins(st.avgPrepMins)}</Text>
            <Text style={[m.td, m.tdNum]}>{st.rating != null ? `${st.rating}★` : '–'}</Text>
          </View>
        ))}
        {!(a.stores?.list || []).length ? <Text style={m.note}>No stores yet</Text> : null}
      </Section>
    </View>
  );
}

const m = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.md },
  kpi: {
    width: '48.5%', backgroundColor: colors.cardBg, borderRadius: radius.lg, padding: spacing.md,
    borderWidth: 1, borderColor: colors.borderColor,
  },
  kpiHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  kpiLabel: { fontSize: 11, fontWeight: '700', color: colors.textSubtle, letterSpacing: 0.4, textTransform: 'uppercase' },
  kpiValue: { fontSize: 22, fontWeight: '800', color: colors.textMain, marginTop: 6 },
  kpiSub: { fontSize: 11, color: colors.textMuted, marginTop: 2 },

  card: {
    backgroundColor: colors.cardBg, borderRadius: radius.lg, padding: spacing.lg, marginBottom: spacing.md,
    borderWidth: 1, borderColor: colors.borderColor,
  },
  cardTitle: { fontSize: 15, fontWeight: '800', color: colors.textMain },
  note: { fontSize: 11, color: colors.textSubtle, marginTop: 3 },
  line: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: spacing.sm, gap: 12 },
  lineLabel: { fontSize: 13, color: colors.textMuted, flex: 1 },
  lineValue: { fontSize: 13, fontWeight: '700', color: colors.textMain },
  divider: { height: 1, backgroundColor: colors.divider, marginTop: spacing.md },

  bars: { flexDirection: 'row', alignItems: 'flex-end', height: 110, gap: 4, marginTop: spacing.md },
  barCol: { flex: 1, alignItems: 'center' },
  bar: { width: '100%', borderRadius: 3, backgroundColor: 'rgba(167,139,250,0.4)' },
  barVal: { fontSize: 8, color: colors.textSubtle, marginBottom: 2 },
  barLabel: { fontSize: 9, color: colors.textMuted, marginTop: 4 },

  liveRow: {
    flexDirection: 'row', backgroundColor: colors.cardBg, borderRadius: radius.lg, borderWidth: 1,
    borderColor: colors.borderColor, paddingVertical: spacing.md, marginBottom: spacing.md,
  },
  liveCell: { flex: 1, alignItems: 'center' },
  liveNum: { fontSize: 22, fontWeight: '800' },
  liveLabel: { fontSize: 11, color: colors.textMuted, marginTop: 2 },

  tableHead: { flexDirection: 'row', marginTop: spacing.md, paddingBottom: 6, borderBottomWidth: 1, borderBottomColor: colors.divider },
  th: { fontSize: 10, fontWeight: '700', color: colors.textSubtle, textTransform: 'uppercase' },
  tr: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.divider },
  td: { fontSize: 12, color: colors.textMain },
  tdNum: { width: 56, textAlign: 'right' },
  dot: { width: 7, height: 7, borderRadius: 4 },
});
