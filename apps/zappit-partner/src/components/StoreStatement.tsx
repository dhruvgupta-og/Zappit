import React, { useCallback, useEffect, useState } from 'react';
import { View, StyleSheet, Modal, ScrollView, TouchableOpacity, ActivityIndicator, Alert } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Text } from './ui/Text';
import { ordersApi } from '../api/orders';
import { colors } from '../theme/colors';

// Payout statement: what Zappit owes a store, per IST day. Numbers come from
// GET /api/stats/store/statement; this screen only shows and exports them.

const IST_MS = 330 * 60 * 1000;
const DAY = 86400000;
const istKey = (t: number) => new Date(t + IST_MS).toISOString().slice(0, 10);

function presetSpan(key: string): { from: string; to: string } {
  const now = Date.now();
  const today = istKey(now);
  if (key === 'yesterday') { const y = istKey(now - DAY); return { from: y, to: y }; }
  if (key === '7d') return { from: istKey(now - 6 * DAY), to: today };
  if (key === 'month') return { from: `${today.slice(0, 8)}01`, to: today };
  if (key === 'last_month') {
    const first = new Date(`${today.slice(0, 8)}01T00:00:00Z`);
    const lastDayPrev = new Date(first.getTime() - DAY);
    const k = lastDayPrev.toISOString().slice(0, 10);
    return { from: `${k.slice(0, 8)}01`, to: k };
  }
  return { from: today, to: today };
}

const PRESETS = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: '7d', label: 'Last 7 days' },
  { key: 'month', label: 'This month' },
  { key: 'last_month', label: 'Last month' },
];

const inr = (n: any) => `₹${(Math.round((Number(n) || 0) * 100) / 100).toLocaleString('en-IN')}`;
const prettyDate = (k: string) => new Date(`${k}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });

export default function StoreStatement({ visible, onClose, storeId, accent = colors.storeAccent }: {
  visible: boolean; onClose: () => void; storeId?: string; accent?: string;
}) {
  const [preset, setPreset] = useState('today');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const { from, to } = presetSpan(preset);
      const res = await ordersApi.getStoreStatement(from, to, storeId);
      if (res?.success) setData(res); else setError(res?.error || 'Could not load the statement.');
    } catch (e: any) {
      setError(e?.response?.data?.error || e?.message || 'Could not load the statement.');
    } finally {
      setLoading(false);
    }
  }, [preset, storeId]);

  useEffect(() => { if (visible) load(); }, [visible, load]);

  const exportCsv = async () => {
    if (!data) return;
    const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const head = [
      `Zappit payout statement`, `Store: ${data.store?.name || ''}`, `Period (IST): ${data.from} to ${data.to}`,
      `Payable (delivered orders, food value): ${data.totals.payable}`, '',
      'Date,Orders,Delivered,Payable,In progress,Cancelled',
      ...data.days.map((d: any) => [d.date, d.orders, d.payableOrders, d.payable, d.inProgress, d.cancelledOrders].join(',')),
      '', 'Order ID,Placed (IST),Status,Counts as,Items,Food value',
      ...data.orders.map((o: any) => [esc(o.id), esc(o.placedAt), esc(o.status), esc(o.kind === 'payable' ? 'Payable' : o.kind === 'in_progress' ? 'In progress' : 'Cancelled'), esc(o.items), o.foodValue].join(',')),
    ].join('\n');
    const fileName = `zappit_statement_${data.from}_${data.to}.csv`;
    try {
      const FS = require('expo-file-system');
      const Share = require('expo-sharing');
      if (FS?.documentDirectory) {
        const uri = FS.documentDirectory + fileName;
        await FS.writeAsStringAsync(uri, head, { encoding: FS.EncodingType.UTF8 });
        if (await Share.isAvailableAsync()) {
          await Share.shareAsync(uri, { mimeType: 'text/csv', dialogTitle: 'Save or share statement' });
          return;
        }
      }
    } catch (_) {}
    try {
      const { Share } = require('react-native');
      await Share.share({ title: fileName, message: head });
    } catch (e: any) {
      Alert.alert('Export failed', e?.message || 'Could not export the statement.');
    }
  };

  const t = data?.totals;
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={s.container} edges={['top', 'bottom']}>
        <View style={[s.strip, { backgroundColor: accent }]} />
        <View style={s.header}>
          <TouchableOpacity onPress={onClose} style={s.back} accessibilityLabel="Close">
            <Ionicons name="arrow-back" size={18} color={colors.textMain} />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={s.title}>Payout statement</Text>
            {data?.store?.name ? <Text style={s.sub}>{data.store.name}</Text> : null}
          </View>
          <TouchableOpacity onPress={exportCsv} disabled={!data} style={[s.exportBtn, !data && { opacity: 0.5 }]}>
            <Ionicons name="download-outline" size={16} color={colors.onPrimary} />
            <Text style={s.exportText}>CSV</Text>
          </TouchableOpacity>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.presets} style={{ flexGrow: 0 }}>
          {PRESETS.map((p) => {
            const on = preset === p.key;
            return (
              <TouchableOpacity key={p.key} onPress={() => setPreset(p.key)} style={[s.chip, on && s.chipOn]}>
                <Text style={[s.chipText, on && s.chipTextOn]}>{p.label}</Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        <ScrollView contentContainerStyle={{ padding: 20, paddingTop: 8, gap: 14 }}>
          {loading && !data ? <ActivityIndicator color={accent} style={{ marginTop: 40 }} /> : null}
          {error ? <Text style={s.error}>{error}</Text> : null}
          {t ? (
            <>
              <View style={s.hero}>
                <Text style={s.heroLabel}>Zappit owes you</Text>
                <Text style={s.heroValue}>{inr(t.payable)}</Text>
                <Text style={s.heroSub}>
                  {t.payableOrders} delivered order{t.payableOrders === 1 ? '' : 's'} · {t.itemsSold} items · {data.from === data.to ? prettyDate(data.from) : `${prettyDate(data.from)} – ${prettyDate(data.to)}`}
                </Text>
                {loading ? <ActivityIndicator size="small" color={accent} style={{ position: 'absolute', right: 16, top: 16 }} /> : null}
              </View>
              <View style={s.tiles}>
                <View style={s.tile}>
                  <Text style={s.tileLabel}>In progress</Text>
                  <Text style={s.tileValue}>{inr(t.inProgress)}</Text>
                  <Text style={s.tileSub}>{t.inProgressOrders} not delivered yet</Text>
                </View>
                <View style={s.tile}>
                  <Text style={s.tileLabel}>Cancelled</Text>
                  <Text style={s.tileValue}>{t.cancelledOrders}</Text>
                  <Text style={s.tileSub}>{inr(t.cancelledValue)} refunded</Text>
                </View>
              </View>
              <Text style={s.note}>
                Payable = food value (price × quantity) of paid orders that were delivered. Delivery and platform fees go to Zappit, and coupon discounts are paid by Zappit, so they don't reduce your payout. Days run midnight to midnight IST.
              </Text>

              {data.days.length > 1 ? (
                <View style={s.card}>
                  <Text style={s.cardTitle}>By day</Text>
                  {data.days.map((d: any) => (
                    <View key={d.date} style={s.row}>
                      <Text style={s.rowDate}>{prettyDate(d.date)}</Text>
                      <Text style={s.rowMeta}>{d.payableOrders} delivered{d.inProgressOrders ? ` · ${d.inProgressOrders} open` : ''}{d.cancelledOrders ? ` · ${d.cancelledOrders} cancelled` : ''}</Text>
                      <Text style={s.rowValue}>{inr(d.payable)}</Text>
                    </View>
                  ))}
                </View>
              ) : null}

              <View style={s.card}>
                <Text style={s.cardTitle}>Orders ({data.orders.length})</Text>
                {data.orders.length === 0 ? <Text style={[s.rowMeta, { paddingVertical: 10 }]}>No paid orders in this period.</Text> : null}
                {[...data.orders].reverse().map((o: any) => (
                  <View key={o.id} style={s.orderRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={s.orderId}>#{String(o.id).slice(-6).toUpperCase()} · {o.placedAt.slice(11)}{data.from !== data.to ? ` · ${prettyDate(o.placedAt.slice(0, 10))}` : ''}</Text>
                      <Text style={s.rowMeta} numberOfLines={1}>{o.items}</Text>
                    </View>
                    <View style={{ alignItems: 'flex-end' }}>
                      <Text style={[s.rowValue, o.kind !== 'payable' && { color: colors.textSubtle, textDecorationLine: o.kind === 'cancelled' ? 'line-through' : 'none' }]}>{inr(o.foodValue)}</Text>
                      <Text style={[s.kind, { color: o.kind === 'payable' ? colors.success : o.kind === 'in_progress' ? colors.warning : colors.errorText }]}>
                        {o.kind === 'payable' ? 'Payable' : o.kind === 'in_progress' ? 'In progress' : 'Cancelled'}
                      </Text>
                    </View>
                  </View>
                ))}
              </View>
            </>
          ) : null}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgColor },
  strip: { height: 3 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingTop: 14, paddingBottom: 10 },
  back: { width: 38, height: 38, borderRadius: 19, backgroundColor: colors.raised, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 20, fontWeight: '800', color: colors.textMain },
  sub: { fontSize: 13, color: colors.textMuted, marginTop: 1 },
  exportBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 36, paddingHorizontal: 12, borderRadius: 10, backgroundColor: colors.primary },
  exportText: { fontSize: 13, fontWeight: '800', color: colors.onPrimary },
  presets: { gap: 8, paddingHorizontal: 20, paddingBottom: 10 },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, backgroundColor: colors.cardBg, borderWidth: 1, borderColor: colors.borderColor },
  chipOn: { backgroundColor: '#FFFFFF', borderColor: '#FFFFFF' },
  chipText: { fontSize: 13, fontWeight: '600', color: colors.textMuted },
  chipTextOn: { color: colors.onPrimary, fontWeight: '700' },
  error: { color: colors.errorText, fontSize: 14, textAlign: 'center', marginTop: 20 },
  hero: { borderRadius: 18, backgroundColor: colors.cardBg, padding: 18, borderWidth: 1, borderColor: colors.borderStrong },
  heroLabel: { fontSize: 13, fontWeight: '600', color: colors.textMuted },
  heroValue: { fontSize: 34, fontWeight: '800', color: colors.textMain, letterSpacing: -0.5, marginTop: 2 },
  heroSub: { fontSize: 13, color: colors.textMuted, marginTop: 4 },
  tiles: { flexDirection: 'row', gap: 8 },
  tile: { flex: 1, padding: 12, borderRadius: 14, backgroundColor: colors.cardBg, gap: 3 },
  tileLabel: { fontSize: 12, fontWeight: '600', color: colors.textMuted },
  tileValue: { fontSize: 20, fontWeight: '800', color: colors.textMain },
  tileSub: { fontSize: 11, color: colors.textSubtle },
  note: { fontSize: 12, lineHeight: 17, color: colors.textSubtle },
  card: { borderRadius: 18, backgroundColor: colors.cardBg, paddingHorizontal: 16, paddingVertical: 6 },
  cardTitle: { fontSize: 15, fontWeight: '700', color: colors.textMain, paddingVertical: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.divider },
  rowDate: { width: 58, fontSize: 14, fontWeight: '700', color: colors.textMain },
  rowMeta: { flex: 1, fontSize: 12, color: colors.textMuted },
  rowValue: { fontSize: 14, fontWeight: '800', color: colors.textMain },
  orderRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.divider },
  orderId: { fontSize: 13, fontWeight: '700', color: colors.textMain },
  kind: { fontSize: 11, fontWeight: '700', marginTop: 2 },
});
