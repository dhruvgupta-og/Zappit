import React, { useEffect, useState, useCallback } from 'react';
import { View, StyleSheet, FlatList, TouchableOpacity, RefreshControl, Alert } from 'react-native';
import { Text } from '../components/ui/Text';
import { useNavigation } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { ordersApi } from '../api/orders';
import { useCartStore } from '../store/cartStore';
import { colors } from '../theme/colors';
import { typography, spacing, radius } from '../theme/typography';
import { Order } from '../types';
import { Skeleton } from '../components/Skeleton';
import { showToast } from '../store/toastStore';
import { useActiveOrderStore } from '../store/activeOrderStore';
import { StatusPill, EmptyState } from '../components/ui/kit';

const OrdersScreen = () => {
  const navigation = useNavigation<any>();
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const reorderItems = useCartStore((s) => s.reorderItems);
  const getCartStoreId = useCartStore((s) => s.getCartStoreId);

  const handleReorder = (order: Order) => {
    try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch {}
    const currentStoreId = getCartStoreId();
    const orderStoreId = (order as any).store_id || order.storeId || '';
    const orderStoreName = (order as any).store_name || order.storeName || 'Campus Store';

    if (!order.items || order.items.length === 0) {
      showToast('No items found in this order.', 'error');
      return;
    }

    const doReorder = () => {
      reorderItems(order.items, orderStoreId, orderStoreName);
      navigation.navigate('CartStack');
    };

    if (currentStoreId && currentStoreId !== orderStoreId) {
      Alert.alert(
        'Replace Current Cart?',
        `Your cart currently contains items from another store. Replace them with items from ${orderStoreName}?`,
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Replace & Re-Order', style: 'destructive', onPress: doReorder },
        ]
      );
    } else {
      doReorder();
    }
  };

  const fetchOrders = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const data = await ordersApi.getAll();
      const sorted = data.sort((a, b) => {
        const d1 = new Date((a as any).created_at || a.createdAt || 0).getTime();
        const d2 = new Date((b as any).created_at || b.createdAt || 0).getTime();
        return d2 - d1;
      });
      setOrders(sorted);
      useActiveOrderStore.getState().fetchActiveOrder(true);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = navigation.addListener('focus', () => {
      fetchOrders();
    });
    return unsubscribe;
  }, [navigation, fetchOrders]);

  const hasActiveOrder = orders.some((o) => {
    const status = ((o as any).order_status || o.status || '').toLowerCase();
    return !['delivered', 'cancelled'].includes(status);
  });

  useEffect(() => {
    fetchOrders();
    if (!hasActiveOrder) return;
    const interval = setInterval(() => fetchOrders(true), 12000);
    return () => clearInterval(interval);
  }, [fetchOrders, hasActiveOrder]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchOrders();
  };

  const renderItem = ({ item }: { item: Order }) => {
    const status = (item as any).order_status || item.status || 'confirmed';
    const isActive = !['delivered', 'cancelled', 'pending'].includes(status);
    const canRate = status === 'delivered' && !(item as any).rating;
    const rating = Number((item as any).rating || 0);
    const created = new Date((item as any).created_at || item.createdAt!);
    const openTracker = () => {
      try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch {}
      navigation.navigate('OrderTracker', { orderIds: item.id || item._id });
    };

    return (
      <TouchableOpacity style={[styles.card, isActive && styles.cardActive]} onPress={openTracker} activeOpacity={0.85}>
        <View style={styles.cardHeader}>
          <View style={styles.storeIcon}>
            <Ionicons name="storefront" size={18} color={colors.primary} />
          </View>
          <View style={{ flex: 1, marginHorizontal: 12 }}>
            <Text style={styles.storeName} numberOfLines={1}>{(item as any).store_name || item.storeName || 'Store'}</Text>
            <Text style={styles.date}>
              {created.toLocaleDateString([], { day: 'numeric', month: 'short' })} · {created.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · ₹{(item as any).total_amount || item.totalAmount}
            </Text>
          </View>
          <StatusPill status={status} />
        </View>

        <Text style={styles.itemsText} numberOfLines={2}>
          {item.items.map((i: any) => `${i.qty || i.quantity || 1} × ${i.name || 'Item'}`).join(', ')}
        </Text>

        <View style={styles.actionsRow}>
          {rating > 0 ? (
            <View style={styles.ratedRow}>
              {[1, 2, 3, 4, 5].map((n) => (
                <Ionicons key={n} name={n <= rating ? 'star' : 'star-outline'} size={13} color={colors.primary} />
              ))}
              <Text style={styles.ratedText}>You rated</Text>
            </View>
          ) : canRate ? (
            <TouchableOpacity style={styles.rateBtn} onPress={openTracker} activeOpacity={0.7}>
              <Ionicons name="star-outline" size={13} color={colors.primary} />
              <Text style={styles.rateBtnText}>Rate order</Text>
            </TouchableOpacity>
          ) : isActive ? (
            <View style={styles.trackRow}>
              <View style={styles.liveDot} />
              <Text style={styles.trackText}>Track live</Text>
            </View>
          ) : <View />}

          {!isActive && status !== 'pending' ? (
            <TouchableOpacity style={styles.reorderBtn} onPress={() => handleReorder(item)} activeOpacity={0.7}>
              <Ionicons name="refresh" size={13} color={colors.onPrimary} />
              <Text style={styles.reorderBtnText}>Reorder</Text>
            </TouchableOpacity>
          ) : (
            <Ionicons name="chevron-forward" size={16} color={colors.textSubtle} />
          )}
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <View style={styles.header}>
        <Text style={styles.title}>Your orders</Text>
      </View>

      {loading ? (
        <View style={{ padding: spacing.xl }}>
          <View style={[styles.card, { padding: spacing.lg, marginBottom: spacing.md }]}>
            <Skeleton width="50%" height={20} borderRadius={6} style={{ marginBottom: 10 }} />
            <Skeleton width="80%" height={14} borderRadius={4} style={{ marginBottom: 16 }} />
            <Skeleton width="30%" height={16} borderRadius={4} />
          </View>
          <View style={[styles.card, { padding: spacing.lg, marginBottom: spacing.md }]}>
            <Skeleton width="50%" height={20} borderRadius={6} style={{ marginBottom: 10 }} />
            <Skeleton width="80%" height={14} borderRadius={4} style={{ marginBottom: 16 }} />
            <Skeleton width="30%" height={16} borderRadius={4} />
          </View>
        </View>
      ) : orders.length === 0 ? (
        <EmptyState
          icon="receipt-outline"
          title="No orders yet"
          text="Your campus orders will show up here."
          action="Browse stores"
          onAction={() => navigation.navigate('Home')}
        />
      ) : (
        <FlatList
          data={orders}
          keyExtractor={(i) => i.id || i._id!}
          renderItem={renderItem}
          contentContainerStyle={{ padding: spacing.xl, paddingBottom: 100 }}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch {}
                onRefresh();
              }}
              tintColor={colors.primary}
              colors={[colors.primary]}
            />
          }
        />
      )}
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgColor },
  header: { paddingHorizontal: spacing.xl, paddingTop: spacing.lg, paddingBottom: spacing.sm },
  title: { ...typography.h2, color: colors.textMain },

  card: {
    backgroundColor: colors.cardBg, borderRadius: radius.lg, padding: spacing.lg,
    marginBottom: spacing.md, borderWidth: 1, borderColor: colors.borderColor,
  },
  cardActive: { borderColor: 'rgba(255,193,7,0.5)' },
  cardHeader: { flexDirection: 'row', alignItems: 'center' },
  storeIcon: {
    width: 40, height: 40, borderRadius: radius.md, backgroundColor: colors.primaryGlow,
    alignItems: 'center', justifyContent: 'center',
  },
  storeName: { fontSize: 15, fontWeight: '700', color: colors.textMain },
  date: { fontSize: 12, color: colors.textSubtle, marginTop: 2 },
  itemsText: { fontSize: 13, color: colors.textMuted, lineHeight: 19, marginTop: spacing.md },
  actionsRow: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    marginTop: spacing.md, paddingTop: spacing.md, borderTopWidth: 1, borderTopColor: colors.divider,
  },
  ratedRow: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  ratedText: { fontSize: 12, color: colors.textSubtle, marginLeft: 6 },
  rateBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    borderWidth: 1, borderColor: colors.primary, paddingHorizontal: 12, paddingVertical: 6, borderRadius: radius.full,
  },
  rateBtnText: { color: colors.primary, fontSize: 12, fontWeight: '700' },
  trackRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.success },
  trackText: { fontSize: 12, fontWeight: '700', color: colors.success },
  reorderBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    backgroundColor: colors.primary, paddingHorizontal: 14, paddingVertical: 7, borderRadius: radius.full,
  },
  reorderBtnText: { color: colors.onPrimary, fontSize: 12, fontWeight: '800' },
});

export default OrdersScreen;
