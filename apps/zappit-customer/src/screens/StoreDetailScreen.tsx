import React, { useState, useEffect, useMemo, useRef } from 'react';
import { View, StyleSheet, ScrollView, Image, TouchableOpacity, Alert, Switch } from 'react-native';
import { useRoute, useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { Text } from '../components/ui/Text';
import { VegMark, RatingBadge, IconButton, EmptyState } from '../components/ui/kit';
import { storesApi } from '../api/stores';
import { useCartStore } from '../store/cartStore';
import { colors } from '../theme/colors';
import { Store, MenuItem } from '../types';
import { Skeleton } from '../components/Skeleton';

const isAvailable = (m: MenuItem) => (m.is_available ?? m.isAvailable ?? m.available ?? true) !== false;
const itemKey = (m: MenuItem) => (m.id || m._id) as string;

const StoreDetailScreen = () => {
  const route = useRoute<any>();
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const { storeId, focusItemId } = route.params;

  const [store, setStore] = useState<Store | null>(null);
  const [menu, setMenu] = useState<MenuItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [vegOnly, setVegOnly] = useState(false);
  const [focused, setFocused] = useState<string | null>(focusItemId || null);

  const scrollRef = useRef<ScrollView>(null);
  const menuTop = useRef(0);
  const sectionY = useRef<Record<string, number>>({});
  const itemY = useRef<Record<string, number>>({});

  const cartItems = useCartStore((s) => s.items);
  const addToCart = useCartStore((s) => s.addToCart);
  const getCartStoreId = useCartStore((s) => s.getCartStoreId);
  const clearCart = useCartStore((s) => s.clearCart);
  const removeFromCart = useCartStore((s) => s.removeFromCart);
  const cartCount = useCartStore((s) => s.getCartCount());
  const cartTotal = useCartStore((s) => s.getCartTotal());

  useEffect(() => {
    (async () => {
      try {
        const { store: s, menu: m } = await storesApi.getById(storeId);
        setStore(s);
        setMenu(m);
      } catch (err) {
        console.error('Failed to fetch store details', err);
      } finally {
        setLoading(false);
      }
    })();
  }, [storeId]);

  // Opened from search: scroll to the dish and highlight it briefly
  useEffect(() => {
    if (!focusItemId || loading) return;
    const t = setTimeout(() => {
      const y = itemY.current[focusItemId];
      if (y !== undefined) scrollRef.current?.scrollTo({ y: Math.max(0, y - 120), animated: true });
    }, 350);
    const clear = setTimeout(() => setFocused(null), 2600);
    return () => { clearTimeout(t); clearTimeout(clear); };
  }, [focusItemId, loading]);

  const sections = useMemo(() => {
    const list = vegOnly ? menu.filter((m) => m.isVeg) : menu;
    const grouped: Record<string, MenuItem[]> = {};
    for (const item of list) {
      const cat = item.category || 'Other';
      (grouped[cat] = grouped[cat] || []).push(item);
    }
    // Available dishes first inside each category
    return Object.entries(grouped).map(([cat, items]) => [cat, [...items].sort((a, b) => Number(isAvailable(b)) - Number(isAvailable(a)))] as const);
  }, [menu, vegOnly]);

  const sId = store ? (store.id || store._id)! : storeId;

  const handleAdd = (item: MenuItem) => {
    if (!store) return;
    try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch {}
    const existing = getCartStoreId();
    if (existing && existing !== sId) {
      Alert.alert(
        'Start a new cart?',
        'Your cart has dishes from another store. You can order from one store at a time.',
        [
          { text: 'Keep cart', style: 'cancel' },
          { text: 'Start new', style: 'destructive', onPress: () => { clearCart(); addToCart(item, sId, store.name); } },
        ],
      );
    } else {
      addToCart(item, sId, store.name);
    }
  };

  const handleRemove = (item: MenuItem) => {
    try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch {}
    removeFromCart(item, sId);
  };

  if (loading) {
    return (
      <View style={[styles.container, { paddingTop: insets.top + 16, paddingHorizontal: 16 }]}>
        <Skeleton width="100%" height={150} borderRadius={20} style={{ marginBottom: 20 }} />
        <Skeleton width="60%" height={22} borderRadius={8} style={{ marginBottom: 20 }} />
        <Skeleton width="100%" height={130} borderRadius={16} style={{ marginBottom: 16 }} />
        <Skeleton width="100%" height={130} borderRadius={16} />
      </View>
    );
  }

  if (!store) {
    return (
      <View style={[styles.container, { justifyContent: 'center' }]}>
        <EmptyState icon="storefront-outline" title="Store not found" action="Go back" onAction={() => navigation.goBack()} />
      </View>
    );
  }

  const queue = store.active_orders_count ?? 0;

  return (
    <View style={styles.container}>
      <ScrollView ref={scrollRef} showsVerticalScrollIndicator={false} stickyHeaderIndices={[2]} contentContainerStyle={{ paddingBottom: cartCount > 0 ? 120 : 40 }}>
        {/* 0: top bar */}
        <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
          <IconButton icon="chevron-back" label="Back" onPress={() => navigation.goBack()} />
          <IconButton icon="search" label="Search dishes" onPress={() => navigation.navigate('Search')} />
        </View>

        {/* 1: store card */}
        <View style={styles.infoCard}>
          {store.image ? <Image source={{ uri: store.image }} style={styles.cover} resizeMode="cover" /> : null}
          <View style={styles.infoBody}>
            <View style={styles.infoRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.storeName}>{store.name}</Text>
                {store.tags && store.tags.length > 0 && <Text style={styles.storeTags}>{store.tags.join(' · ')}</Text>}
              </View>
              <View style={{ alignItems: 'center', gap: 3 }}>
                <RatingBadge rating={store.rating} count={store.rating_count} />
                {store.rating_count ? <Text style={styles.ratingCount}>{store.rating_count} ratings</Text> : null}
              </View>
            </View>
            <View style={styles.divider} />
            <View style={styles.metaRow}>
              {store.is_open ? (
                <>
                  <Text style={[styles.meta, { color: colors.primary }]}>
                    <Ionicons name="flash" size={13} color={colors.primary} /> {store.delivery_time_mins ? `${store.delivery_time_mins} min` : '10–15 min'}
                  </Text>
                  <Text style={[styles.meta, { color: queue > 3 ? colors.warning : colors.success }]}>
                    {queue === 0 ? 'No queue' : `${queue} ${queue === 1 ? 'order' : 'orders'} in kitchen`}
                  </Text>
                </>
              ) : (
                <Text style={[styles.meta, { color: colors.errorText }]}>Closed now · not taking orders</Text>
              )}
            </View>
          </View>
        </View>

        {/* 2: sticky category bar */}
        <View style={styles.stickyBar}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 16, alignItems: 'center' }}>
            <View style={styles.vegToggle}>
              <Switch
                value={vegOnly}
                onValueChange={setVegOnly}
                trackColor={{ false: colors.borderStrong, true: colors.vegGreen }}
                thumbColor="#fff"
                style={{ transform: [{ scale: 0.8 }] }}
                accessibilityLabel="Veg only"
              />
              <Text style={styles.chipText}>Veg</Text>
            </View>
            {sections.map(([cat]) => (
              <TouchableOpacity
                key={cat}
                style={styles.catChip}
                onPress={() => {
                  const y = sectionY.current[cat];
                  if (y !== undefined) scrollRef.current?.scrollTo({ y: menuTop.current + y - 60, animated: true });
                }}
              >
                <Text style={styles.chipText}>{cat}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>

        {/* 3: menu */}
        <View style={styles.menu} onLayout={(e) => { menuTop.current = e.nativeEvent.layout.y; }}>
          {sections.length === 0 && <EmptyState icon="leaf-outline" title={vegOnly ? 'No veg dishes here' : 'No dishes yet'} />}
          {sections.map(([cat, items]) => (
            <View key={cat} onLayout={(e) => { sectionY.current[cat] = e.nativeEvent.layout.y; }}>
              <Text style={styles.sectionTitle}>{cat} <Text style={styles.sectionCount}>({items.length})</Text></Text>
              {items.map((item) => {
                const id = itemKey(item);
                const inCart = cartItems[`${sId}_${id}`];
                const available = store.is_open && isAvailable(item);
                return (
                  <View
                    key={id}
                    onLayout={(e) => { itemY.current[id] = menuTop.current + (sectionY.current[cat] || 0) + e.nativeEvent.layout.y; }}
                    style={[styles.item, focused === id && styles.itemFocused, !available && { opacity: 0.55 }]}
                  >
                    <View style={{ flex: 1, gap: 4 }}>
                      <VegMark veg={!!item.isVeg} />
                      <Text style={styles.itemName}>{item.name}</Text>
                      <Text style={styles.itemPrice}>₹{item.price}</Text>
                      {(item.desc || item.description) ? (
                        <Text style={styles.itemDesc} numberOfLines={2}>{item.desc || item.description}</Text>
                      ) : null}
                    </View>
                    <View style={styles.itemRight}>
                      {item.image ? (
                        <Image source={{ uri: item.image }} style={styles.itemImg} />
                      ) : (
                        <View style={[styles.itemImg, styles.itemImgFallback]}>
                          <Ionicons name="restaurant-outline" size={28} color={colors.textSubtle} />
                        </View>
                      )}
                      <View style={styles.addWrap}>
                        {!available ? (
                          <View style={[styles.addBtn, { backgroundColor: colors.raised }]}>
                            <Text style={[styles.addText, { color: colors.textMuted, fontSize: 12 }]}>{store.is_open ? 'SOLD OUT' : 'CLOSED'}</Text>
                          </View>
                        ) : inCart ? (
                          <View style={[styles.addBtn, styles.stepper]}>
                            <TouchableOpacity onPress={() => handleRemove(item)} style={styles.stepBtn} accessibilityLabel={`Remove one ${item.name}`}>
                              <Ionicons name="remove" size={18} color={colors.onPrimary} />
                            </TouchableOpacity>
                            <Text style={styles.stepQty}>{inCart.qty}</Text>
                            <TouchableOpacity onPress={() => handleAdd(item)} style={styles.stepBtn} accessibilityLabel={`Add one ${item.name}`}>
                              <Ionicons name="add" size={18} color={colors.onPrimary} />
                            </TouchableOpacity>
                          </View>
                        ) : (
                          <TouchableOpacity style={styles.addBtn} onPress={() => handleAdd(item)} accessibilityLabel={`Add ${item.name}`}>
                            <Text style={styles.addText}>ADD</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    </View>
                  </View>
                );
              })}
            </View>
          ))}
        </View>
      </ScrollView>

      {/* Cart bar */}
      {cartCount > 0 && (
        <View style={[styles.cartWrap, { paddingBottom: Math.max(insets.bottom, 14) }]}>
          <TouchableOpacity style={styles.cartBar} activeOpacity={0.9} onPress={() => navigation.navigate('CartStack')}>
            <View>
              <Text style={styles.cartCount}>{cartCount} {cartCount === 1 ? 'item' : 'items'} added</Text>
              <Text style={styles.cartTotal}>₹{cartTotal}</Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Text style={styles.cartAction}>View cart</Text>
              <Ionicons name="chevron-forward" size={18} color="#fff" />
            </View>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgColor },
  topBar: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 16, paddingBottom: 12 },
  infoCard: { marginHorizontal: 16, borderRadius: 20, backgroundColor: colors.cardBg, overflow: 'hidden' },
  cover: { width: '100%', height: 130 },
  infoBody: { padding: 16, gap: 10 },
  infoRow: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  storeName: { fontSize: 24, fontWeight: '800', color: colors.textMain, letterSpacing: -0.5 },
  storeTags: { fontSize: 14, color: colors.textMuted, marginTop: 3 },
  ratingCount: { fontSize: 11, color: colors.textMuted, fontWeight: '600' },
  divider: { height: 1, backgroundColor: colors.borderColor },
  metaRow: { flexDirection: 'row', gap: 14, flexWrap: 'wrap' },
  meta: { fontSize: 13, fontWeight: '700', color: colors.textMuted },

  stickyBar: { backgroundColor: colors.bgColor, paddingVertical: 12 },
  vegToggle: { height: 36, paddingRight: 12, paddingLeft: 2, borderRadius: 10, borderWidth: 1, borderColor: colors.borderStrong, flexDirection: 'row', alignItems: 'center' },
  catChip: { height: 36, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: colors.borderStrong, justifyContent: 'center' },
  chipText: { fontSize: 13, fontWeight: '700', color: colors.textMain },

  menu: { paddingHorizontal: 16 },
  sectionTitle: { fontSize: 18, fontWeight: '800', color: colors.textMain, marginTop: 8, marginBottom: 4 },
  sectionCount: { fontSize: 14, fontWeight: '600', color: colors.textMuted },
  item: { flexDirection: 'row', gap: 14, paddingVertical: 18, borderBottomWidth: 1, borderBottomColor: colors.divider, borderStyle: 'dashed' },
  itemFocused: { backgroundColor: colors.primaryGlow, marginHorizontal: -16, paddingHorizontal: 16 },
  itemName: { fontSize: 17, fontWeight: '700', color: colors.textMain },
  itemPrice: { fontSize: 15, fontWeight: '600', color: colors.textMain },
  itemDesc: { fontSize: 13, color: colors.textMuted, lineHeight: 18 },
  itemRight: { width: 124, height: 136, alignItems: 'center' },
  itemImg: { width: 124, height: 120, borderRadius: 16 },
  itemImgFallback: { backgroundColor: colors.raised, alignItems: 'center', justifyContent: 'center' },
  addWrap: { position: 'absolute', bottom: 0, left: 12, right: 12 },
  addBtn: { height: 38, borderRadius: 10, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 4 },
  addText: { color: colors.addGreen, fontSize: 15, fontWeight: '800' },
  stepper: { backgroundColor: colors.primary, flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 2 },
  stepBtn: { width: 34, height: 38, alignItems: 'center', justifyContent: 'center' },
  stepQty: { fontSize: 16, fontWeight: '800', color: colors.onPrimary },

  cartWrap: { position: 'absolute', left: 12, right: 12, bottom: 0 },
  cartBar: { height: 58, borderRadius: 16, backgroundColor: colors.addGreen, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18, shadowColor: '#000', shadowOpacity: 0.4, shadowRadius: 14, shadowOffset: { width: 0, height: 8 }, elevation: 8 },
  cartCount: { color: '#fff', fontSize: 13, fontWeight: '700' },
  cartTotal: { color: '#fff', fontSize: 16, fontWeight: '800' },
  cartAction: { color: '#fff', fontSize: 16, fontWeight: '800' },
});

export default StoreDetailScreen;
