import React, { useState, useEffect, useRef } from 'react';
import { View, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, Alert, Animated } from 'react-native';
import { Text } from '../components/ui/Text';
import { TextInput } from '../components/ui/TextInput';
import { useNavigation } from '@react-navigation/native';
import { WebView } from 'react-native-webview';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiClient } from '../api/client';
import { paymentApi } from '../api/payment';
import { storesApi } from '../api/stores';
import { College } from '../types';
import { useCartStore } from '../store/cartStore';
import { useAuthStore } from '../store/authStore';
import { colors } from '../theme/colors';
import { typography, spacing, radius } from '../theme/typography';
import { showToast } from '../store/toastStore';
import { useActiveOrderStore } from '../store/activeOrderStore';

interface PaymentSession {
  orderId: string;
  keyId: string;
  amount: number;
  totalToPay: number;
  dbOrderIds: string[];
}

const CheckoutScreen = () => {
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();

  const itemsMap = useCartStore((state) => state.items);
  const cartItems = Object.values(itemsMap);
  const cartTotal = useCartStore((state) => state.getCartTotal());
  const storeId = useCartStore((state) => state.getCartStoreId());
  const storeName = useCartStore((state) => state.getCartStoreName());
  const clearCart = useCartStore((state) => state.clearCart);

  const { profile } = useAuthStore();

  const [address, setAddress] = useState('Engineering Block A');
  const [roomDetails, setRoomDetails] = useState('');
  const [selectedBlock, setSelectedBlock] = useState<any>(null);
  const [collegeDetails, setCollegeDetails] = useState<College | null>(null);
  const [additionalNote, setAdditionalNote] = useState('');
  const [deliveryFee, setDeliveryFee] = useState(0);
  const [allFees, setAllFees] = useState<Array<{ name: string; type: string; value: number }>>([]);
  const [couponCode, setCouponCode] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<any>(null);
  const [couponError, setCouponError] = useState('');
  const [applying, setApplying] = useState(false);

  const [processing, setProcessing] = useState(false);
  const [paymentSession, setPaymentSession] = useState<PaymentSession | null>(null);
  const [paymentHtml, setPaymentHtml] = useState<string | null>(null);
  const [animationPhase, setAnimationPhase] = useState(0); // 0=none, 1=placed, 2=zapp, 3=confirmed
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const scaleAnim = useRef(new Animated.Value(0.5)).current;

  useEffect(() => {
    AsyncStorage.getItem('userAddress').then((v) => v && setAddress(v));
    paymentApi.getDeliveryFee().then(setDeliveryFee).catch(() => setDeliveryFee(0));
    paymentApi.getAllFees().then(setAllFees).catch(() => setAllFees([]));

    const cid = profile?.college_id;
    if (cid) {
      storesApi.getColleges().then(colleges => {
        const c = colleges.find(x => x.id === cid || x._id === cid);
        if (c) {
          setCollegeDetails(c);
          if (c.blocks && c.blocks.length > 0) {
            setSelectedBlock(c.blocks[0]);
          }
        }
      }).catch(() => {});
    }
  }, [profile?.college_id]);

  const handleApplyCoupon = async () => {
    if (!couponCode.trim()) return;
    setApplying(true);
    setCouponError('');
    try {
      const res = await paymentApi.verifyCoupon(couponCode.toUpperCase().trim());
      if (res.success && res.coupon) {
        if (res.coupon.active === false) {
          setCouponError('This coupon is inactive');
        } else {
          setAppliedCoupon(res.coupon);
          setCouponCode('');
        }
      } else {
        setCouponError('Invalid coupon code');
      }
    } catch (err: any) {
      setCouponError(err.response?.data?.error || 'Invalid coupon');
    } finally {
      setApplying(false);
    }
  };

  const discount = appliedCoupon ? Math.round((cartTotal * appliedCoupon.discount_percent) / 100) : 0;

  // 1. Config fees (or fallback to legacy deliveryFee if allFees not loaded yet)
  let computedFees: Array<{ name: string; type: string; amount: number }> = [];

  if (allFees && allFees.length > 0) {
    computedFees = allFees.map(f => ({
      name: f.name,
      type: f.type,
      amount: f.type === 'percent'
        ? Math.round((cartTotal * Number(f.value)) / 100)
        : Number(f.value),
    }));
  } else if (deliveryFee > 0) {
    computedFees = [{ name: 'Delivery Fee', type: 'flat', amount: deliveryFee }];
  }

  // 2. Add Block Fee if hostel block is selected
  if (collegeDetails?.blocks && collegeDetails.blocks.length > 0 && selectedBlock && (selectedBlock.deliveryFee || 0) > 0) {
    computedFees.push({
      name: `Block Fee (${selectedBlock.name.trim()})`,
      type: 'flat',
      amount: selectedBlock.deliveryFee || 0,
    });
  }

  const totalFeesAmount = computedFees.reduce((s, f) => s + f.amount, 0);
  const totalToPay = Math.max(0, cartTotal + totalFeesAmount - discount);

  const legacyDeliveryFee = computedFees.find(f => f.name?.toLowerCase().includes('delivery'))?.amount || deliveryFee;

  const handleCancelPayment = () => {
    Alert.alert(
      'Cancel Payment?',
      'Are you sure you want to cancel this order?',
      [
        { text: 'Continue Payment', style: 'cancel' },
        {
          text: 'Cancel Order',
          style: 'destructive',
          onPress: () => {
            if (paymentSession?.orderId) {
              apiClient.post('/api/orders/cancel-unpaid', { razorpay_order_id: paymentSession.orderId }).catch(() => {});
            }
            setPaymentSession(null);
            setPaymentHtml(null);
            setProcessing(false);
          },
        },
      ]
    );
  };

  const startPayment = async () => {
    const hasBlocks = collegeDetails?.blocks && collegeDetails.blocks.length > 0;
    if (hasBlocks) {
      if (!roomDetails.trim()) {
        try { Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning); } catch {}
        showToast('Please enter your Room / Floor details.', 'error');
        return;
      }
    } else {
      if (!address.trim()) {
        try { Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning); } catch {}
        showToast('Please enter your delivery address.', 'error');
        return;
      }
    }
    setProcessing(true);

    try {
      const userCollegeId = profile?.college_id || '';

      // 1. Create order on backend (Edge generates Razorpay Order AND QR in parallel!)
      const res = await paymentApi.createOrder({
        amount: cartTotal,
        items: cartItems.map(c => ({
          id: c.menuItem.id || c.menuItem._id,
          _id: c.menuItem.id || c.menuItem._id,
          name: c.menuItem.name,
          price: c.menuItem.price,
          qty: c.qty,
          storeId: c.storeId,
          storeName: c.storeName,
        })),
        storeId: storeId!,
        storeName: storeName!,
        block_id: selectedBlock?.id,
        block_name: selectedBlock?.name?.trim(),
        address: hasBlocks ? `${selectedBlock?.name?.trim() || ''}, ${roomDetails.trim()}` : address.trim(),
        deliveryAddress: hasBlocks ? `${selectedBlock?.name?.trim() || ''}, ${roomDetails.trim()}` : address.trim(),
        deliveryFee: legacyDeliveryFee,
        coupon_code: appliedCoupon?.code,
        couponCode: appliedCoupon?.code,
        additionalNote: additionalNote.trim(),
        college_id: userCollegeId,
      });

      if (!res.success) throw new Error(res.error || 'Failed to create order');

      const razorpayKey = res.key_id;
      if (!razorpayKey) throw new Error('Payment gateway configuration missing. Please retry.');

      const finalAmount = Math.round(Number(res.amount) / 100);

      // 2. Generate Razorpay Checkout HTML to load in WebView
      const html = `
        <!DOCTYPE html>
        <html>
          <head>
            <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
            <style>
              body { background-color: #0B132B; color: #FFC107; font-family: -apple-system, sans-serif; display: flex; flex-direction: column; justify-content: center; align-items: center; height: 100vh; margin: 0; padding: 20px; text-align: center; }
              .spinner { border: 4px solid rgba(255,193,7,0.2); border-left-color: #FFC107; border-radius: 50%; width: 40px; height: 40px; animation: spin 1s linear infinite; margin-bottom: 20px; }
              @keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }
            </style>
          </head>
          <body>
            <div class="spinner"></div>
            <h2>Opening Secure Payment...</h2>
            <p style="color: #9CA3AF; font-size: 14px;">Select your preferred UPI app below.</p>
            <script src="https://checkout.razorpay.com/v1/checkout.js"></script>
            <script>
              function postToApp(data) {
                if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
                  window.ReactNativeWebView.postMessage(JSON.stringify(data));
                }
              }

              try {
                var options = {
                  key: "${razorpayKey}",
                  amount: "${res.amount}",
                  currency: "${res.currency || 'INR'}",
                  name: "Zappit",
                  description: "Campus Delivery",
                  order_id: "${res.order_id}",
                  prefill: {
                    name: "${(profile?.name || '').replace(/"/g, '\\"')}",
                    email: "${(profile?.email || '').replace(/"/g, '\\"')}",
                    contact: "${(profile?.phone || '').replace(/"/g, '\\"')}"
                  },
                  theme: { color: "#FFC107" },
                  handler: function(response) {
                    postToApp({
                      status: 'success',
                      razorpay_order_id: response.razorpay_order_id,
                      razorpay_payment_id: response.razorpay_payment_id,
                      razorpay_signature: response.razorpay_signature
                    });
                  },
                  modal: {
                    ondismiss: function() {
                      postToApp({ status: 'dismissed', razorpay_order_id: "${res.order_id}" });
                    }
                  }
                };

                var rzp = new Razorpay(options);
                rzp.on('payment.failed', function(response) {
                  var errDesc = response.error ? (response.error.description || response.error.reason || 'Payment failed') : 'Payment failed';
                  postToApp({ status: 'failed', razorpay_order_id: "${res.order_id}", error: errDesc });
                });
                rzp.open();
              } catch (err) {
                postToApp({ status: 'failed', error: err.message || 'Could not open payment gateway' });
              }
            </script>
          </body>
        </html>
      `;

      setPaymentHtml(html);
      setPaymentSession({
        orderId: res.order_id,
        keyId: razorpayKey,
        amount: res.amount,
        totalToPay: finalAmount,
        dbOrderIds: res.db_order_ids || [],
      });
    } catch (err: any) {
      let errMsg = err.response?.data?.error || err.response?.data?.message || err.message || 'Could not start payment';
      if (err.message === 'Network Error' || err.code === 'ECONNABORTED') {
        errMsg = 'Connection timed out or network unavailable. Please verify your internet connection and try again.';
      }
      showToast(errMsg, 'error');
    } finally {
      setProcessing(false);
    }
  };

  const triggerPopAnimation = () => {
    fadeAnim.setValue(0);
    scaleAnim.setValue(0.4);
    Animated.parallel([
      Animated.timing(fadeAnim, { toValue: 1, duration: 300, useNativeDriver: true }),
      Animated.spring(scaleAnim, { toValue: 1, friction: 4, tension: 60, useNativeDriver: true }),
    ]).start();
  };

  const handleWebViewMessage = async (event: any) => {
    try {
      const data = JSON.parse(event.nativeEvent.data);
      if (data.status === 'dismissed') {
        setPaymentSession(null);
        setPaymentHtml(null);
        setProcessing(false);
      } else if (data.status === 'cancelled') {
        setPaymentSession(null);
        setPaymentHtml(null);
        setProcessing(false);
        if (data.razorpay_order_id) {
          apiClient.post('/api/orders/cancel-unpaid', { razorpay_order_id: data.razorpay_order_id }).catch(() => {});
        }
        showToast('Payment was cancelled.', 'info');
      } else if (data.status === 'failed') {
        setPaymentSession(null);
        setPaymentHtml(null);
        setProcessing(false);
        if (data.razorpay_order_id) {
          apiClient.post('/api/orders/cancel-unpaid', { razorpay_order_id: data.razorpay_order_id }).catch(() => {});
        }
        showToast(data.error || 'Payment failed.', 'error');
      } else if (data.status === 'success') {
        setPaymentSession(null);
        setPaymentHtml(null);
        setAnimationPhase(1);
        triggerPopAnimation();

        // Verify Payment
        try {
          const verifyRes = await paymentApi.verifyPayment({
            razorpay_order_id: data.razorpay_order_id,
            razorpay_payment_id: data.razorpay_payment_id,
            razorpay_signature: data.razorpay_signature,
          });

          if (verifyRes.success) {
            clearCart();
            useActiveOrderStore.getState().fetchActiveOrder(true);
            const orderIds = verifyRes.orderIds;

            // Send order confirmation email
            try {
              await apiClient.post('/api/send-order-email', { orderIds });
            } catch (emailErr) {
              console.warn('[Zappit] Email send failed (non-critical):', emailErr);
            }

            // Phase 2: ZAPP!
            setTimeout(() => {
              setAnimationPhase(2);
              triggerPopAnimation();
            }, 1200);

            // Phase 3: Confirmed!
            setTimeout(() => {
              setAnimationPhase(3);
              triggerPopAnimation();
            }, 2600);

            // Redirect to order tracker
            setTimeout(() => {
              setAnimationPhase(0);
              setProcessing(false);
              navigation.replace('OrderTracker', { orderIds });
            }, 4200);
          } else if (verifyRes.retryable) {
            setAnimationPhase(0);
            setProcessing(false);
            Alert.alert(
              '⚠️ Almost There!',
              `Your payment was received but we had a brief server issue confirming your order.\n\nYour money is SAFE.\n\nPlease wait 30 seconds and tap "Retry" — or contact support with Payment ID:\n${data.razorpay_payment_id}`,
              [
                {
                  text: 'Retry',
                  onPress: async () => {
                    setProcessing(true);
                    try {
                      const retryRes = await paymentApi.verifyPayment({
                        razorpay_order_id: data.razorpay_order_id,
                        razorpay_payment_id: data.razorpay_payment_id,
                        razorpay_signature: data.razorpay_signature,
                      });
                      if (retryRes.success) {
                        clearCart();
                        useActiveOrderStore.getState().fetchActiveOrder(true);
                        navigation.replace('OrderTracker', { orderIds: retryRes.orderIds });
                      } else {
                        Alert.alert('Contact Support', `Payment ID: ${data.razorpay_payment_id}\n\nPlease share this with support.`);
                      }
                    } catch {
                      Alert.alert('Contact Support', `Payment ID: ${data.razorpay_payment_id}`);
                    } finally {
                      setProcessing(false);
                    }
                  }
                },
                { text: 'Copy Payment ID', onPress: () => { } },
              ]
            );
          } else {
            throw new Error('Verification failed on server');
          }
        } catch (vErr: any) {
          setAnimationPhase(0);
          setProcessing(false);
          Alert.alert('Verification Failed', vErr.message);
        }
      }
    } catch (e) {
      console.error('WebView message parse error', e);
    }
  };

  // ── PAYMENT SUCCESS ANIMATION SCREEN ──────────────────────────────────────
  if (animationPhase > 0) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bgColor, alignItems: 'center', justifyContent: 'center', padding: 32 }}>
        <Animated.View style={{ opacity: fadeAnim, transform: [{ scale: scaleAnim }], alignItems: 'center' }}>
          {animationPhase === 1 && (
            <>
              <View style={{ width: 100, height: 100, borderRadius: 50, backgroundColor: colors.successGlow, alignItems: 'center', justifyContent: 'center', marginBottom: 20, borderWidth: 3, borderColor: colors.success }}>
                <Ionicons name="checkmark" size={52} color={colors.success} />
              </View>
              <Text style={{ fontSize: 26, fontWeight: '900', color: colors.textMain, marginBottom: 8 }}>Order Placed!</Text>
              <Text style={{ fontSize: 15, color: colors.textMuted }}>Hang tight...</Text>
            </>
          )}

          {animationPhase === 2 && (
            <>
              <View style={{ width: 128, height: 128, borderRadius: 64, backgroundColor: colors.primaryGlow, alignItems: 'center', justifyContent: 'center', marginBottom: 8 }}>
                <Ionicons name="flash" size={84} color={colors.primary} />
              </View>
              <Text style={{ fontSize: 48, fontWeight: '900', color: colors.primary, fontStyle: 'italic', letterSpacing: 4, textShadowColor: 'rgba(0,0,0,0.3)', textShadowOffset: { width: 2, height: 2 }, textShadowRadius: 4 }}>ZAPP!</Text>
            </>
          )}

          {animationPhase === 3 && (
            <>
              <View style={{ width: 100, height: 100, borderRadius: 50, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', marginBottom: 20 }}>
                <Ionicons name="flash" size={48} color={colors.onPrimary} />
              </View>
              <Text style={{ fontSize: 26, fontWeight: '900', color: colors.textMain, marginBottom: 8 }}>Confirmed!</Text>
              <Text style={{ fontSize: 14, color: colors.textMuted }}>Redirecting to tracker...</Text>
              <ActivityIndicator color={colors.primary} style={{ marginTop: 16 }} />
            </>
          )}
        </Animated.View>
      </View>
    );
  }

  // ── PAYMENT GATEWAY SCREEN ────────────────────────────────────────────────
  if (paymentSession && paymentHtml) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bgColor }}>
        <View style={{ height: insets.top, backgroundColor: colors.navBg }} />

        {/* Top Header */}
        <View style={styles.paymentHeader}>
          <TouchableOpacity onPress={handleCancelPayment} style={styles.cancelPaymentBtn}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Ionicons name="close" size={14} color={colors.errorText} />
              <Text style={styles.cancelPaymentText}>Cancel</Text>
            </View>
          </TouchableOpacity>
          <View style={{ alignItems: 'center' }}>
            <Text style={styles.paymentHeaderLabel}>AMOUNT TO PAY</Text>
            <Text style={styles.paymentHeaderAmount}>₹{paymentSession.totalToPay}</Text>
          </View>
          <View style={styles.secureBadge}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Ionicons name="lock-closed" size={11} color={colors.success} />
              <Text style={styles.secureBadgeText}>SECURE</Text>
            </View>
          </View>
        </View>

        {/* Razorpay Standard Checkout WebView */}
        <View style={{ flex: 1 }}>
          <WebView
            originWhitelist={['*']}
            source={{ html: paymentHtml, baseUrl: 'https://checkout.razorpay.com' }}
            onMessage={handleWebViewMessage}
            style={{ flex: 1, backgroundColor: colors.bgColor }}
            javaScriptEnabled={true}
            domStorageEnabled={true}
            thirdPartyCookiesEnabled={true}
            mixedContentMode="always"
            startInLoadingState={true}
            renderLoading={() => (
              <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bgColor, justifyContent: 'center', alignItems: 'center' }]}>
                <ActivityIndicator size="large" color={colors.primary} />
                <Text style={{ color: colors.textMuted, marginTop: 12, fontSize: 13 }}>Loading payment options...</Text>
              </View>
            )}
            onError={(syntheticEvent) => {
              const { nativeEvent } = syntheticEvent;
              console.warn('WebView error: ', nativeEvent);
              Alert.alert('Payment Error', nativeEvent.description || 'Failed to load payment gateway.');
              setPaymentSession(null);
              setPaymentHtml(null);
              setProcessing(false);
            }}
          />
        </View>
      </View>
    );
  }

  // ── MAIN CHECKOUT SCREEN ──────────────────────────────────────────────────
  return (
    <View style={styles.container}>
      <View style={[styles.header, { marginTop: insets.top }]}>
        <TouchableOpacity
          onPress={() => {
            try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch {}
            navigation.goBack();
          }}
          style={styles.backBtn}
        >
          <Ionicons name="arrow-back" size={20} color={colors.textMain} />
        </TouchableOpacity>
        <Text style={styles.title}>Checkout</Text>
        <View style={{ width: 38 }} />
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: spacing.xl, paddingBottom: 120 }}>
        {/* Delivery Address */}
        <View style={styles.card}>
          <View style={styles.cardHead}><Ionicons name="location" size={16} color={colors.primary} /><Text style={styles.cardTitle}>Deliver to</Text></View>
          
          {collegeDetails?.blocks && collegeDetails.blocks.length > 0 ? (
            <>
              <Text style={{ color: colors.textMuted, fontSize: 13, marginBottom: 8 }}>Select Block / Hostel</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: spacing.md }}>
                {collegeDetails.blocks.map((b: any, i: number) => (
                  <TouchableOpacity
                    key={i}
                    onPress={() => {
                      try { Haptics.selectionAsync(); } catch {}
                      setSelectedBlock(b);
                    }}
                    style={{
                      paddingHorizontal: 16, paddingVertical: 10,
                      borderRadius: radius.full, borderWidth: 1,
                      borderColor: selectedBlock?.name === b.name ? colors.primary : colors.borderColor,
                      backgroundColor: selectedBlock?.name === b.name ? colors.primaryGlow : colors.raised,
                      marginRight: 8,
                    }}
                  >
                    <Text style={{ color: selectedBlock?.name === b.name ? colors.primary : colors.textMain, fontWeight: '600' }}>
                      {b.name}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
              
              <Text style={{ color: colors.textMuted, fontSize: 13, marginBottom: 8 }}>Floor & Room No.</Text>
              <View style={styles.inputWrapper}>
                <Ionicons name="business-outline" size={18} color={colors.textMuted} style={{ marginRight: 8 }} />
                <TextInput
                  style={styles.input}
                  value={roomDetails}
                  onChangeText={setRoomDetails}
                  placeholder="e.g. 2nd Floor, Room 204"
                  placeholderTextColor={colors.textMuted}
                />
              </View>
            </>
          ) : (
            <View style={styles.inputWrapper}>
              <Ionicons name="location-outline" size={18} color={colors.textMuted} style={{ marginRight: 8 }} />
              <TextInput
                style={styles.input}
                value={address}
                onChangeText={(txt) => {
                  setAddress(txt);
                  AsyncStorage.setItem('userAddress', txt);
                }}
                placeholder="Hostel / Room details"
                placeholderTextColor={colors.textMuted}
              />
            </View>
          )}
        </View>

        {/* Additional Note */}
        <View style={styles.card}>
          <View style={styles.cardHead}><Ionicons name="create-outline" size={16} color={colors.primary} /><Text style={styles.cardTitle}>Note for the kitchen</Text></View>
          <View style={styles.inputWrapper}>
            <Ionicons name="document-text-outline" size={18} color={colors.textMuted} style={{ marginRight: 8 }} />
            <TextInput
              style={styles.input}
              value={additionalNote}
              onChangeText={setAdditionalNote}
              placeholder="e.g. Extra chutney, less spicy"
              placeholderTextColor={colors.textMuted}
              maxLength={150}
            />
          </View>
        </View>

        {/* Coupon */}
        <View style={styles.card}>
          <View style={styles.cardHead}><Ionicons name="pricetag" size={16} color={colors.offerBlue} /><Text style={styles.cardTitle}>Offers and coupons</Text></View>
          {!appliedCoupon ? (
            <>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <View style={[styles.inputWrapper, { flex: 1, marginBottom: 0 }]}>
                  <Ionicons name="pricetag-outline" size={16} color={colors.textMuted} style={{ marginRight: 8 }} />
                  <TextInput
                    style={styles.input}
                    value={couponCode}
                    onChangeText={setCouponCode}
                    placeholder="Enter code"
                    placeholderTextColor={colors.textMuted}
                    autoCapitalize="characters"
                  />
                </View>
                <TouchableOpacity
                  style={styles.applyBtn}
                  onPress={() => {
                    try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch {}
                    handleApplyCoupon();
                  }}
                  disabled={applying}
                >
                  {applying ? <ActivityIndicator color={colors.onPrimary} /> : <Text style={styles.applyBtnText}>Apply</Text>}
                </TouchableOpacity>
              </View>
              {couponError ? <Text style={styles.errorText}>{couponError}</Text> : null}
            </>
          ) : (
            <View style={styles.appliedCouponBox}>
              <Ionicons name="checkmark-circle" size={22} color={colors.success} style={{ marginRight: 10 }} />
              <View style={{ flex: 1 }}>
                <Text style={styles.appliedCode}>{appliedCoupon.code} applied</Text>
                <Text style={styles.appliedDesc}>You save ₹{discount} ({appliedCoupon.discount_percent}% off)</Text>
              </View>
              <TouchableOpacity onPress={() => setAppliedCoupon(null)}>
                <Text style={styles.removeText}>Remove</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>

        {/* Bill Summary */}
        <View style={styles.card}>
          <View style={styles.cardHead}><Ionicons name="receipt-outline" size={16} color={colors.primary} /><Text style={styles.cardTitle}>Bill details</Text></View>
          <View style={styles.billRow}>
            <Text style={styles.billText}>Item Total</Text>
            <Text style={styles.billText}>₹{cartTotal}</Text>
          </View>
          {computedFees.map((fee, i) => (
            <View key={i} style={styles.billRow}>
              <Text style={styles.billText}>{fee.name}</Text>
              <Text style={styles.billText}>₹{fee.amount}</Text>
            </View>
          ))}
          {appliedCoupon && (
            <View style={styles.billRow}>
              <Text style={styles.discountText}>Coupon Discount ({appliedCoupon.discount_percent}%)</Text>
              <Text style={styles.discountText}>-₹{discount}</Text>
            </View>
          )}
          <View style={styles.divider} />
          <View style={styles.billRow}>
            <Text style={styles.totalText}>To Pay</Text>
            <Text style={styles.totalAmount}>₹{totalToPay}</Text>
          </View>
        </View>
      </ScrollView>

      {/* Footer */}
      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 20) }]}>
        <View>
          <Text style={styles.footerLabel}>TO PAY</Text>
          <Text style={styles.footerTotal}>₹{totalToPay}</Text>
        </View>
        <TouchableOpacity
          style={[styles.payBtn, processing && { opacity: 0.7 }]}
          onPress={() => {
            try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium); } catch {}
            startPayment();
          }}
          disabled={processing}
        >
          {processing ? (
            <ActivityIndicator color={colors.onPrimary} />
          ) : (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={styles.payBtnText}>Pay securely</Text>
              <Ionicons name="shield-checkmark" size={16} color={colors.onPrimary} />
            </View>
          )}
        </TouchableOpacity>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgColor },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: spacing.lg, paddingVertical: spacing.md,
  },
  backBtn: {
    width: 38, height: 38, borderRadius: 19, backgroundColor: colors.raised,
    alignItems: 'center', justifyContent: 'center',
  },
  title: { ...typography.h3, color: colors.textMain },

  card: {
    backgroundColor: colors.cardBg, padding: spacing.lg, borderRadius: radius.lg,
    marginBottom: spacing.md, borderWidth: 1, borderColor: colors.borderColor,
  },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: spacing.md },
  cardTitle: { fontSize: 15, fontWeight: '700', color: colors.textMain },
  inputWrapper: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: colors.raised, borderRadius: radius.md,
    borderWidth: 1, borderColor: colors.borderColor, paddingHorizontal: spacing.md,
  },
  input: { flex: 1, paddingVertical: 12, color: colors.textMain, fontSize: 15 },

  applyBtn: {
    backgroundColor: colors.primary, borderRadius: radius.md,
    paddingHorizontal: spacing.lg, justifyContent: 'center', alignItems: 'center',
  },
  applyBtnText: { color: colors.onPrimary, fontWeight: '700' },
  errorText: { color: colors.errorText, fontSize: 12, marginTop: 8, fontWeight: '600' },

  appliedCouponBox: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: colors.successGlow, padding: spacing.md, borderRadius: radius.md,
    borderWidth: 1, borderColor: 'rgba(52,211,153,0.35)',
  },
  appliedCode: { color: colors.textMain, fontWeight: '800', fontSize: 14 },
  appliedDesc: { color: colors.success, fontSize: 12, fontWeight: '600', marginTop: 2 },
  removeText: { color: colors.errorText, fontWeight: '700', fontSize: 13 },

  billRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: spacing.sm },
  billText: { fontSize: 14, color: colors.textMuted },
  discountText: { fontSize: 14, color: colors.success, fontWeight: '600' },
  divider: { height: 1, backgroundColor: colors.divider, marginVertical: spacing.md },
  totalText: { fontSize: 16, fontWeight: '700', color: colors.textMain },
  totalAmount: { fontSize: 18, fontWeight: '800', color: colors.textMain },

  footer: {
    position: 'absolute', bottom: 0, left: 0, right: 0,
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    backgroundColor: colors.navBg, paddingHorizontal: spacing.xl, paddingTop: spacing.lg,
    borderTopWidth: 1, borderTopColor: colors.divider,
  },
  footerLabel: { fontSize: 11, fontWeight: '700', color: colors.textSubtle, letterSpacing: 0.6, marginBottom: 2 },
  footerTotal: { fontSize: 22, fontWeight: '800', color: colors.textMain },
  payBtn: {
    backgroundColor: colors.primary, borderRadius: radius.lg,
    paddingHorizontal: 26, paddingVertical: 15,
  },
  payBtnText: { color: colors.onPrimary, fontWeight: '800', fontSize: 16 },

  paymentHeader: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    backgroundColor: colors.navBg, paddingHorizontal: 16, paddingVertical: 12,
    borderBottomWidth: 1, borderBottomColor: colors.divider,
  },
  cancelPaymentBtn: {
    paddingVertical: 6, paddingHorizontal: 10, borderRadius: radius.full,
    backgroundColor: colors.errorGlow,
  },
  cancelPaymentText: { color: colors.errorText, fontSize: 13, fontWeight: '700' },
  paymentHeaderLabel: { fontSize: 10, fontWeight: '700', color: colors.textSubtle, letterSpacing: 0.6 },
  paymentHeaderAmount: { fontSize: 18, fontWeight: '800', color: colors.primary },
  secureBadge: {
    paddingHorizontal: 8, paddingVertical: 4, borderRadius: radius.full,
    backgroundColor: colors.successGlow,
  },
  secureBadgeText: { fontSize: 10, fontWeight: '800', color: colors.success },
});

export default CheckoutScreen;
