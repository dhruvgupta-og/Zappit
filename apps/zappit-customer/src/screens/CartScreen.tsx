import React, { useState, useEffect } from 'react';
import { View, StyleSheet, ScrollView, TouchableOpacity } from 'react-native';
import { Text } from '../components/ui/Text';
import { useNavigation, useRoute } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useCartStore } from '../store/cartStore';
import { colors } from '../theme/colors';
import { VegMark, IconButton, PrimaryButton, EmptyState } from '../components/ui/kit';
import { paymentApi } from '../api/payment';
import { SafeAreaView } from 'react-native-safe-area-context';

const CartScreen = () => {
  const navigation = useNavigation<any>();
  const route = useRoute();
  // As a tab the screen sits above the tab bar; opened from a store it is full screen
  const isTab = route.name === 'Cart';
  const itemsMap = useCartStore((state) => state.items);
  const cartItems = Object.values(itemsMap);
  const cartTotal = useCartStore((state) => state.getCartTotal());
  const storeName = useCartStore((state) => state.getCartStoreName());
  const storeId = useCartStore((state) => state.getCartStoreId());
  const addToCart = useCartStore((state) => state.addToCart);
  const removeFromCart = useCartStore((state) => state.removeFromCart);
  const clearCart = useCartStore((state) => state.clearCart);

  const [allFees, setAllFees] = useState<Array<{ name: string; type: string; value: number }>>([]);
  const [deliveryFee, setDeliveryFee] = useState(0);

  useEffect(() => {
    paymentApi.getDeliveryFee().then(setDeliveryFee).catch(() => setDeliveryFee(0));
    paymentApi.getAllFees().then(setAllFees).catch(() => setAllFees([]));
  }, []);

  const computedFees = allFees.map(f => ({
    name: f.name,
    type: f.type,
    amount: f.type === 'percent'
      ? Math.round((cartTotal * Number(f.value)) / 100)
      : Number(f.value),
  }));
  const totalFeesAmount = computedFees.reduce((s, f) => s + f.amount, 0);
  const totalToPay = Math.max(0, cartTotal + (computedFees.length > 0 ? totalFeesAmount : deliveryFee));

  const tapLight = () => { try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch {} };

  if (cartItems.length === 0) {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
        <View style={styles.header}>
          <Text style={styles.title}>Your cart</Text>
        </View>
        <EmptyState
          icon="bag-handle-outline"
          title="Your cart is empty"
          text="Add a dish from any campus store and it will show up here."
          action="Browse stores"
          onAction={() => { tapLight(); navigation.navigate('Home'); }}
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <View style={styles.header}>
        {navigation.canGoBack() ? (
          <IconButton icon="chevron-back" label="Back" onPress={() => { tapLight(); navigation.goBack(); }} />
        ) : <View style={{ width: 44 }} />}
        <View style={{ flex: 1, alignItems: 'center' }}>
          <Text style={styles.title}>Your cart</Text>
          <Text style={styles.subtitle}>{storeName}</Text>
        </View>
        <TouchableOpacity
          hitSlop={10}
          onPress={() => {
            try { Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning); } catch {}
            clearCart();
          }}
        >
          <Text style={styles.clearText}>Clear</Text>
        </TouchableOpacity>
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 140 }}>
        <View style={styles.card}>
          {cartItems.map((item, i) => (
            <View key={item.menuItem.id || item.menuItem._id} style={[styles.itemRow, i > 0 && styles.itemDivider]}>
              <VegMark veg={!!item.menuItem.isVeg} size={13} />
              <View style={{ flex: 1 }}>
                <Text style={styles.itemName}>{item.menuItem.name}</Text>
                <Text style={styles.itemUnit}>₹{item.menuItem.price} each</Text>
              </View>
              <View style={styles.stepper}>
                <TouchableOpacity accessibilityLabel={`Remove one ${item.menuItem.name}`} onPress={() => { tapLight(); removeFromCart(item.menuItem, storeId!); }} style={styles.stepBtn}>
                  <Ionicons name="remove" size={16} color={colors.primary} />
                </TouchableOpacity>
                <Text style={styles.stepQty}>{item.qty}</Text>
                <TouchableOpacity accessibilityLabel={`Add one ${item.menuItem.name}`} onPress={() => { tapLight(); addToCart(item.menuItem, storeId!, storeName!); }} style={styles.stepBtn}>
                  <Ionicons name="add" size={16} color={colors.primary} />
                </TouchableOpacity>
              </View>
              <Text style={styles.itemTotal}>₹{item.menuItem.price * item.qty}</Text>
            </View>
          ))}
          <TouchableOpacity style={styles.addMore} onPress={() => storeId && navigation.navigate('StoreDetail', { storeId })}>
            <Ionicons name="add-circle-outline" size={18} color={colors.primary} />
            <Text style={styles.addMoreText}>Add more items</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.card}>
          <Text style={styles.billTitle}>Bill details</Text>
          <View style={styles.billRow}>
            <Text style={styles.billText}>Item total</Text>
            <Text style={styles.billText}>₹{cartTotal}</Text>
          </View>
          {computedFees.map((fee, i) => (
            <View key={i} style={styles.billRow}>
              <Text style={styles.billText}>{fee.name}</Text>
              <Text style={styles.billText}>₹{fee.amount}</Text>
            </View>
          ))}
          {computedFees.length === 0 && deliveryFee > 0 && (
            <View style={styles.billRow}>
              <Text style={styles.billText}>Delivery fee</Text>
              <Text style={styles.billText}>₹{deliveryFee}</Text>
            </View>
          )}
          <View style={styles.billDivider} />
          <View style={styles.billRow}>
            <Text style={styles.billBold}>To pay</Text>
            <Text style={styles.billBold}>₹{totalToPay}</Text>
          </View>
          <Text style={styles.billNote}>Coupons and hostel block fees are applied at checkout.</Text>
        </View>
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: isTab ? 90 : 28 }]}>
        <PrimaryButton title={`Checkout · ₹${totalToPay}`} onPress={() => navigation.getParent()?.navigate('Checkout') || navigation.navigate('Checkout')} />
      </View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgColor },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  title: { fontSize: 20, fontWeight: '800', color: colors.textMain },
  subtitle: { fontSize: 13, color: colors.textMuted },
  clearText: { color: colors.errorText, fontWeight: '700', fontSize: 14 },
  card: { backgroundColor: colors.cardBg, borderRadius: 18, padding: 16 },
  itemRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 },
  itemDivider: { borderTopWidth: 1, borderTopColor: colors.divider },
  itemName: { fontSize: 15, fontWeight: '700', color: colors.textMain },
  itemUnit: { fontSize: 12, color: colors.textMuted, marginTop: 1 },
  stepper: { flexDirection: 'row', alignItems: 'center', height: 34, borderRadius: 10, borderWidth: 1, borderColor: colors.borderStrong },
  stepBtn: { width: 30, height: 34, alignItems: 'center', justifyContent: 'center' },
  stepQty: { minWidth: 18, textAlign: 'center', fontSize: 14, fontWeight: '800', color: colors.textMain },
  itemTotal: { width: 56, textAlign: 'right', fontSize: 15, fontWeight: '700', color: colors.textMain },
  addMore: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 12, marginTop: 4, borderTopWidth: 1, borderTopColor: colors.divider },
  addMoreText: { fontSize: 14, fontWeight: '700', color: colors.primary },
  billTitle: { fontSize: 16, fontWeight: '800', color: colors.textMain, marginBottom: 10 },
  billRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 },
  billText: { fontSize: 14, color: colors.textMuted },
  billDivider: { height: 1, backgroundColor: colors.divider, marginVertical: 6 },
  billBold: { fontSize: 17, fontWeight: '800', color: colors.textMain },
  billNote: { fontSize: 12, color: colors.textSubtle, marginTop: 4 },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: 16, backgroundColor: colors.bgColor, borderTopWidth: 1, borderTopColor: colors.divider },
});

export default CartScreen;
