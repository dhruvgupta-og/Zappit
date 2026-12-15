import React, { useEffect, useState, useRef } from 'react';
import { View, StyleSheet, TouchableOpacity, ScrollView, Animated, Linking, Alert, ActivityIndicator, Share } from 'react-native';
import { Text } from '../components/ui/Text';
import { TextInput } from '../components/ui/TextInput';
import { useRoute, useNavigation } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { ordersApi } from '../api/orders';
import { useCartStore } from '../store/cartStore';
import { colors } from '../theme/colors';
import { typography, spacing, radius } from '../theme/typography';
import { Order } from '../types';
import { showToast } from '../store/toastStore';
import { RiderInfo } from '../api/orders';
import RiderMap from '../components/RiderMap';
import { StatusPill, IconButton, PrimaryButton, VegMark, EmptyState } from '../components/ui/kit';

// ── Status steps matching the backend exactly ──────────────────────────────
const STATUS_STEPS = [
  {
    key: 'confirmed',
    label: 'Order confirmed',
    icon: 'checkmark-circle' as keyof typeof Ionicons.glyphMap,
    desc: 'Your payment was received. Store has been notified.',
    color: '#10B981',
  },
  {
    key: 'preparing',
    label: 'Preparing your food',
    icon: 'restaurant' as keyof typeof Ionicons.glyphMap,
    desc: 'The store is cooking your order right now.',
    color: '#F59E0B',
  },
  {
    key: 'ready',
    label: 'Ready for pickup',
    icon: 'cube' as keyof typeof Ionicons.glyphMap,
    desc: 'Your order is packed and ready. Waiting for delivery partner.',
    color: '#3B82F6',
  },
  {
    key: 'out_for_delivery',
    label: 'On the way',
    icon: 'bicycle' as keyof typeof Ionicons.glyphMap,
    desc: 'Your rider is heading to you. Keep your PIN ready.',
    color: '#8B5CF6',
  },
  {
    key: 'picked_up',
    label: 'Picked up',
    icon: 'bicycle' as keyof typeof Ionicons.glyphMap,
    desc: 'Delivery partner has picked up your order.',
    color: '#8B5CF6',
  },
  {
    key: 'delivered',
    label: 'Delivered',
    icon: 'checkmark-done-circle' as keyof typeof Ionicons.glyphMap,
    desc: 'Enjoy your meal! Thanks for ordering with Zappit.',
    color: '#10B981',
  },
];

// Typical campus ride from store to hostel, used for the arrival countdown
const RIDE_MINS = 8;
const RATING_WORDS = ['', 'Terrible', 'Bad', 'Okay', 'Good', 'Loved it'];
const GOOD_TAGS = ['Tasty', 'Hot and fresh', 'Fast delivery', 'Good packaging', 'Good portion'];
const BAD_TAGS = ['Cold food', 'Late delivery', 'Missing item', 'Poor packaging', 'Small portion'];

const statusIndex = (status: string) => {
  const idx = STATUS_STEPS.findIndex(s => s.key === status);
  return idx >= 0 ? idx : 0;
};

const OrderTrackerScreen = () => {
  const route = useRoute<any>();
  const navigation = useNavigation<any>();
  const { orderIds } = route.params || {};

  const primaryOrderId = Array.isArray(orderIds)
    ? orderIds[0]
    : typeof orderIds === 'string'
    ? orderIds.split(',')[0]
    : orderIds;
  const [order, setOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState(true);
  const pulse = useRef(new Animated.Value(1)).current;

  // Rating & Feedback State
  const [selectedRating, setSelectedRating] = useState<number>(5);
  const [ratingFeedback, setRatingFeedback] = useState<string>('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [isSubmittingRating, setIsSubmittingRating] = useState<boolean>(false);
  const [hasRatedLocally, setHasRatedLocally] = useState<boolean>(false);
  const [rider, setRider] = useState<RiderInfo | null>(null);
  const [now, setNow] = useState(Date.now());

  const reorderItems = useCartStore((s) => s.reorderItems);
  const getCartStoreId = useCartStore((s) => s.getCartStoreId);

  const handleWhatsAppSupport = () => {
    const orderNum = primaryOrderId ? `#${String(primaryOrderId).slice(-6).toUpperCase()}` : '';
    const storeName = (order as any)?.store_name || order?.storeName || '';
    const amount = (order as any)?.total_amount || order?.totalAmount ? ` (₹${(order as any)?.total_amount || order?.totalAmount})` : '';
    const text = encodeURIComponent(
      `Hi Zappit Support, I need help with my Order ${orderNum}${storeName ? ` from ${storeName}` : ''}${amount}.`
    );
    const url = `whatsapp://send?phone=918463037671&text=${text}`;
    Linking.canOpenURL(url).then((supported) => {
      if (supported) {
        Linking.openURL(url);
      } else {
        Linking.openURL(`https://wa.me/918463037671?text=${text}`);
      }
    }).catch(() => {
      Linking.openURL(`https://wa.me/918463037671?text=${text}`);
    });
  };

  const handleShareOrder = async () => {
    try {
      const store = (order as any)?.store_name || order?.storeName || 'Campus Store';
      const orderNum = primaryOrderId ? `#${String(primaryOrderId).slice(-6).toUpperCase()}` : '';
      await Share.share({
        message: `🍔 Tracking my Zappit order ${orderNum} from ${store}! Track live on campus delivery: https://zappit.shop/track/${primaryOrderId}`,
        title: `Zappit Order ${orderNum}`,
      });
    } catch {}
  };

  const getEtaInfo = () => {
    const isOrderCancelled = (order as any)?.order_status === 'cancelled' || order?.status === 'cancelled';
    const isOrderDelivered = (order as any)?.order_status === 'delivered' || order?.status === 'delivered';
    if (isOrderCancelled) return { time: 'Cancelled', desc: 'Order was cancelled', progress: 0 };
    if (isOrderDelivered) return { time: 'Delivered', desc: 'Arrived at your room. Enjoy!', progress: 1 };

    const status = (order as any)?.order_status || order?.status || 'confirmed';
    const prepMins = (order as any)?.prep_time_mins;
    const expectedReadyAt = (order as any)?.expected_ready_at;
    const storeQueue = Number((order as any)?.store_active_orders || 0);

    const queueDesc = storeQueue > 1 ? ` • ${storeQueue} orders in kitchen` : '';

    if (status === 'confirmed') {
      return {
        time: '~15-20 mins',
        desc: `Order received. Kitchen notified${queueDesc}`,
        progress: 0.2,
      };
    }

    if (status === 'preparing') {
      if (expectedReadyAt && prepMins) {
        const readyTimeMs = new Date(expectedReadyAt).getTime();
        const minsRemaining = Math.max(1, Math.round((readyTimeMs - Date.now()) / 60000));
        const readyTimeStr = new Date(expectedReadyAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

        const acceptedAtMs = (order as any)?.accepted_at ? new Date((order as any).accepted_at).getTime() : Date.now() - 60000;
        const totalPrepMs = prepMins * 60000;
        const elapsed = Math.max(0, Date.now() - acceptedAtMs);
        const prepProgress = Math.min(0.70, Math.max(0.25, 0.25 + (elapsed / totalPrepMs) * 0.45));

        return {
          time: `~${minsRemaining} mins`,
          desc: `Chef set ${prepMins}m prep time • Ready by ${readyTimeStr}${queueDesc}`,
          progress: prepProgress,
        };
      }
      return {
        time: '~12-15 mins',
        desc: `Chef is preparing your food fresh${queueDesc}`,
        progress: 0.5,
      };
    }

    if (status === 'ready') {
      return {
        time: '~5-8 mins',
        desc: 'Packed and ready. Waiting for rider pickup',
        progress: 0.75,
      };
    }

    if (status === 'picked_up' || status === 'out_for_delivery') {
      return {
        time: '~3-5 mins',
        desc: 'Rider picked up your order and is heading to your block',
        progress: 0.90,
      };
    }

    return { time: '~15-20 mins', desc: 'Heading your way', progress: 0.4 };
  };

  const getStepTimestamp = (key: string): string | null => {
    if (!order) return null;
    const format = (iso?: string | null) => {
      if (!iso) return null;
      try {
        return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      } catch {
        return null;
      }
    };
    if (key === 'confirmed') return format((order as any).created_at || (order as any).createdAt);
    if (key === 'preparing') return format((order as any).accepted_at);
    if (key === 'ready') return format((order as any).ready_at);
    if (key === 'out_for_delivery' || key === 'picked_up') return format((order as any).picked_up_at);
    if (key === 'delivered') return format((order as any).delivered_at);
    return null;
  };

  const handleReorder = () => {
    if (!order || !order.items || order.items.length === 0) return;
    const currentStoreId = getCartStoreId();
    const orderStoreId = (order as any).store_id || order.storeId || '';
    const orderStoreName = (order as any).store_name || order.storeName || 'Campus Store';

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

  const handleRatingSubmit = async () => {
    if (!primaryOrderId) return;
    setIsSubmittingRating(true);
    try {
      const combinedFeedback = [
        ...selectedTags,
        ratingFeedback.trim(),
      ].filter(Boolean).join(' • ');

      await ordersApi.submitRating(primaryOrderId, selectedRating, combinedFeedback);
      setHasRatedLocally(true);
      showToast(`Thank you! Your ${selectedRating}-star rating is submitted.`, 'success');
      fetchOrder();
    } catch (err: any) {
      showToast(err?.response?.data?.error || err.message || 'Could not submit rating.', 'error');
    } finally {
      setIsSubmittingRating(false);
    }
  };

  const toggleTag = (tag: string) => {
    if (selectedTags.includes(tag)) {
      setSelectedTags(selectedTags.filter((t) => t !== tag));
    } else {
      setSelectedTags([...selectedTags, tag]);
    }
  };

  // Animated pulse for current step
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1.3, duration: 700, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 1, duration: 700, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, []);

  const fetchOrder = async () => {
    try {
      const data = await ordersApi.getById(primaryOrderId);
      if (data) setOrder(data);
    } catch (e) {
      console.error('OrderTracker fetch error:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchOrder();
    const interval = setInterval(fetchOrder, 5000); // poll every 5s like web
    return () => clearInterval(interval);
  }, [primaryOrderId]);

  // ── Live rider: poll name/phone/location while the order is on the way ──
  const liveStatus = order?.order_status || order?.status || '';
  const onTheWay = liveStatus === 'out_for_delivery' || liveStatus === 'picked_up';
  useEffect(() => {
    if (!onTheWay || !primaryOrderId) { setRider(null); return; }
    let alive = true;
    const load = () => ordersApi.getRider(String(primaryOrderId)).then((r) => { if (alive) setRider(r); }).catch(() => {});
    load();
    const iv = setInterval(load, 10000);
    return () => { alive = false; clearInterval(iv); };
  }, [onTheWay, primaryOrderId]);

  // 1-second tick drives the arrival countdown
  useEffect(() => {
    if (!onTheWay) return;
    const iv = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(iv);
  }, [onTheWay]);

  if (loading) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.centered}>
          <ActivityIndicator color={colors.primary} size="large" />
          <Text style={{ color: colors.textMuted, marginTop: 12, fontSize: 15 }}>Loading your order...</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!order) {
    return (
      <SafeAreaView style={styles.container}>
        <EmptyState
          icon="receipt-outline"
          title="Order not found"
          text="We couldn't find this order on your account."
          action="Back to home"
          onAction={() => navigation.navigate('Main', { screen: 'Home' })}
        />
      </SafeAreaView>
    );
  }

  const currentStepIdx = statusIndex(order.order_status || order.status || '');
  const currentStep = STATUS_STEPS[currentStepIdx];
  const isCancelled = (order.order_status || order.status) === 'cancelled';
  const isDelivered = (order.order_status || order.status) === 'delivered';
  // OTP from the authenticated orders API — field is delivery_otp
  const otp = (order as any).delivery_otp;
  const showOtp = !!otp && !isDelivered && !isCancelled;

  const orderId = (order as any).id || (order as any)._id || '';
  const eta = getEtaInfo();

  // Arrival countdown: campus rides take about RIDE_MINS from pickup
  const pickedAt = rider?.picked_up_at || (order as any).picked_up_at;
  const arriveAt = pickedAt ? new Date(pickedAt).getTime() + RIDE_MINS * 60000 : null;
  const remainingMs = arriveAt ? arriveAt - now : null;
  const countdown = remainingMs == null
    ? null
    : remainingMs <= 0
      ? 'Any moment'
      : `${Math.floor(remainingMs / 60000)}:${String(Math.floor((remainingMs % 60000) / 1000)).padStart(2, '0')}`;
  const riderPhone = rider?.phone || (order as any).delivery_phone || null;
  const locAgeSec = rider?.location ? Math.max(0, Math.round((now - new Date(rider.location.at).getTime()) / 1000)) : null;

  const visibleSteps = STATUS_STEPS.filter(s => s.key !== 'picked_up');
  const effectiveCurrentIdx = currentStepIdx >= STATUS_STEPS.findIndex(s => s.key === 'picked_up')
    ? currentStepIdx - 1
    : currentStepIdx;

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {/* ── HEADER ── */}
      <View style={styles.header}>
        <IconButton
          icon="close"
          label="Close"
          onPress={() => {
            try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch {}
            navigation.navigate('Main', { screen: 'Home' });
          }}
        />
        <View style={{ flex: 1, marginLeft: 12 }}>
          <Text style={styles.headerStore} numberOfLines={1}>{(order as any).store_name || 'Your order'}</Text>
          <Text style={styles.headerId}>Order #{String(orderId).slice(-6).toUpperCase()}</Text>
        </View>
        <StatusPill status={isCancelled ? 'cancelled' : (order.order_status || order.status || 'confirmed')} />
      </View>

      <ScrollView contentContainerStyle={{ padding: spacing.lg, paddingBottom: 40 }}>

        {/* ── ETA HERO ── */}
        {!isCancelled && !isDelivered && (
          <View style={styles.etaCard}>
            <View style={styles.etaRing}>
              <Animated.View style={[styles.etaRingPulse, { transform: [{ scale: pulse }] }]} />
              <Ionicons name={currentStep?.icon || 'flash'} size={30} color={colors.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.etaLabel}>{onTheWay ? 'ARRIVING IN' : 'ESTIMATED ARRIVAL'}</Text>
              <Text style={styles.etaTime}>{onTheWay && countdown ? countdown : eta.time}</Text>
              <Text style={styles.etaDesc}>{eta.desc}</Text>
            </View>
          </View>
        )}
        {!isCancelled && !isDelivered && (
          <View style={styles.etaProgressBg}>
            <View style={[styles.etaProgressBar, { width: `${Math.round(eta.progress * 100)}%` }]} />
          </View>
        )}

        {/* ── LIVE RIDER ── */}
        {onTheWay && (
          <View style={styles.riderCard}>
            {rider?.location ? (
              <View style={{ marginBottom: spacing.md }}>
                <RiderMap lat={rider.location.lat} lng={rider.location.lng} />
                <View style={styles.mapBadge}>
                  <View style={styles.liveDot} />
                  <Text style={styles.mapBadgeText}>
                    LIVE{locAgeSec != null ? ` · ${locAgeSec < 60 ? `${locAgeSec}s` : `${Math.round(locAgeSec / 60)}m`} ago` : ''}
                  </Text>
                </View>
              </View>
            ) : (
              <View style={styles.noMap}>
                <Ionicons name="navigate-circle-outline" size={18} color={colors.textSubtle} />
                <Text style={styles.noMapText}>Live location shows up here once your rider shares it.</Text>
              </View>
            )}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View style={styles.riderAvatar}>
                <Text style={styles.riderInitial}>{(rider?.name || 'R').trim().charAt(0).toUpperCase()}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.riderName} numberOfLines={1}>{rider?.name || 'Your rider'}</Text>
                <Text style={styles.riderSub}>is bringing your order</Text>
              </View>
              {riderPhone ? (
                <TouchableOpacity
                  accessibilityLabel="Call rider"
                  style={styles.callBtn}
                  onPress={() => {
                    try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch {}
                    Linking.openURL(`tel:${riderPhone}`);
                  }}
                >
                  <Ionicons name="call" size={18} color={colors.onPrimary} />
                </TouchableOpacity>
              ) : null}
              {riderPhone ? (
                <TouchableOpacity
                  accessibilityLabel="WhatsApp rider"
                  style={styles.waBtn}
                  onPress={() => {
                    try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch {}
                    const num = String(riderPhone).replace(/\D/g, '');
                    const orderNum = primaryOrderId ? `#${String(primaryOrderId).slice(-6).toUpperCase()}` : '';
                    const msg = encodeURIComponent(`Hi, I am waiting for my Zappit order ${orderNum} at ${(order as any).delivery_address || (order as any).address || 'my room'}.`);
                    Linking.openURL(`https://wa.me/${num}?text=${msg}`);
                  }}
                >
                  <Ionicons name="logo-whatsapp" size={18} color="#25D366" />
                </TouchableOpacity>
              ) : null}
            </View>
          </View>
        )}

        {/* ── DELIVERY PIN ── */}
        {showOtp && (
          <View style={styles.otpCard}>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Ionicons name="key" size={14} color={colors.primary} />
                <Text style={styles.otpCardTitle}>Delivery PIN</Text>
              </View>
              <Text style={styles.otpCardSubtitle}>Share it with your rider only when the order reaches you.</Text>
            </View>
            <Text style={styles.otpValue}>{otp}</Text>
          </View>
        )}

        {/* ── STATUS TIMELINE ── */}
        {!isCancelled && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Order status</Text>
            {visibleSteps.map((step, displayIdx) => {
              const isDone = displayIdx <= effectiveCurrentIdx;
              const isCurrent = displayIdx === effectiveCurrentIdx;
              const isLast = displayIdx === visibleSteps.length - 1;
              const ts = getStepTimestamp(step.key);
              return (
                <View key={step.key} style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
                  <View style={{ alignItems: 'center', width: 28 }}>
                    <View style={[
                      styles.stepDot,
                      isDone && { backgroundColor: isCurrent ? colors.primary : colors.success, borderColor: 'transparent' },
                    ]}>
                      {isDone ? (
                        <Ionicons name={isCurrent ? step.icon : 'checkmark'} size={14} color={colors.onPrimary} />
                      ) : null}
                    </View>
                    {!isLast && (
                      <View style={[styles.connector, { backgroundColor: displayIdx < effectiveCurrentIdx ? colors.success : colors.borderColor }]} />
                    )}
                  </View>
                  <View style={{ flex: 1, paddingTop: 3, paddingBottom: isLast ? 0 : 18, paddingLeft: 12 }}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Text style={[styles.stepLabel, isDone && { color: colors.textMain }, isCurrent && { fontWeight: '800' }]}>
                        {step.label}
                      </Text>
                      {ts ? <Text style={styles.stepTimestamp}>{ts}</Text> : null}
                    </View>
                    {isCurrent && <Text style={styles.stepDesc}>{step.desc}</Text>}
                  </View>
                </View>
              );
            })}
          </View>
        )}

        {isCancelled && (
          <View style={[styles.card, { borderColor: colors.error, alignItems: 'center' }]}>
            <Ionicons name="close-circle-outline" size={44} color={colors.error} style={{ marginBottom: 8 }} />
            <Text style={{ fontSize: 18, fontWeight: '800', color: colors.errorText }}>Order cancelled</Text>
            <Text style={{ fontSize: 13, color: colors.textMuted, textAlign: 'center', marginTop: 6 }}>
              If you paid, the refund reaches your account in 5 to 7 business days.
            </Text>
          </View>
        )}

        {/* ── RATE YOUR ORDER ── */}
        {isDelivered && (
          ((order as any).rating || hasRatedLocally) ? (
            <View style={[styles.card, { alignItems: 'center', paddingVertical: spacing.xl }]}>
              <Ionicons name="checkmark-circle" size={40} color={colors.success} style={{ marginBottom: 6 }} />
              <Text style={{ fontSize: 16, fontWeight: '800', color: colors.textMain }}>Thanks for rating</Text>
              <View style={{ flexDirection: 'row', gap: 4, marginTop: 8 }}>
                {[1, 2, 3, 4, 5].map((s) => (
                  <Ionicons key={s} name={s <= Number((order as any).rating || selectedRating) ? 'star' : 'star-outline'} size={20} color={colors.primary} />
                ))}
              </View>
              {(order as any).rating_feedback ? (
                <Text style={{ fontSize: 12, color: colors.textMuted, marginTop: 8, textAlign: 'center' }}>
                  "{(order as any).rating_feedback}"
                </Text>
              ) : null}
            </View>
          ) : (
            <View style={[styles.card, { borderColor: colors.primary }]}>
              <Text style={styles.rateTitle}>How was your order?</Text>
              <Text style={styles.rateSub}>Your rating helps {(order as any).store_name || 'the store'} and other students.</Text>
              <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 10, marginBottom: 6 }}>
                {[1, 2, 3, 4, 5].map((star) => (
                  <TouchableOpacity
                    key={star}
                    accessibilityLabel={`${star} star${star > 1 ? 's' : ''}`}
                    onPress={() => {
                      try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch {}
                      if ((star >= 4) !== (selectedRating >= 4)) setSelectedTags([]);
                      setSelectedRating(star);
                    }}
                    activeOpacity={0.7}
                  >
                    <Ionicons name={star <= selectedRating ? 'star' : 'star-outline'} size={36} color={colors.primary} />
                  </TouchableOpacity>
                ))}
              </View>
              <Text style={styles.rateWord}>{RATING_WORDS[selectedRating]}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center', marginBottom: 14 }}>
                {(selectedRating >= 4 ? GOOD_TAGS : BAD_TAGS).map((tag) => {
                  const on = selectedTags.includes(tag);
                  return (
                    <TouchableOpacity key={tag} onPress={() => toggleTag(tag)} style={[styles.ratingTag, on && styles.ratingTagActive]}>
                      <Text style={[styles.ratingTagText, on && styles.ratingTagTextActive]}>{tag}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              <TextInput
                style={styles.ratingInput}
                placeholder="Anything else for the store? (optional)"
                value={ratingFeedback}
                onChangeText={setRatingFeedback}
                maxLength={200}
              />
              <PrimaryButton
                title={`Submit ${selectedRating}-star rating`}
                onPress={handleRatingSubmit}
                loading={isSubmittingRating}
                disabled={isSubmittingRating}
              />
            </View>
          )
        )}

        {/* ── DELIVERY DETAILS ── */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Delivering to</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Ionicons name="location" size={16} color={colors.primary} />
            <Text style={{ fontSize: 14, color: colors.textMuted, flex: 1 }}>
              {(order as any).delivery_address || (order as any).address || 'N/A'}
            </Text>
          </View>
        </View>

        {/* ── ORDER SUMMARY ── */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Your order</Text>
          {((order as any).items || []).map((item: any, i: number) => (
            <View key={i} style={styles.itemRow}>
              <VegMark veg={item.isVeg !== false && item.is_veg !== false} size={12} />
              <Text style={{ fontSize: 14, color: colors.textMuted, flex: 1, marginLeft: 8 }}>
                {item.qty || item.quantity || 1} × {item.name}
              </Text>
              <Text style={{ fontSize: 14, fontWeight: '700', color: colors.textMain }}>
                ₹{(item.price || 0) * (item.qty || item.quantity || 1)}
              </Text>
            </View>
          ))}
          <View style={[styles.itemRow, { borderTopWidth: 1, borderTopColor: colors.divider, marginTop: 8, paddingTop: 12 }]}>
            <Text style={{ fontSize: 15, fontWeight: '800', color: colors.textMain, flex: 1 }}>Total paid</Text>
            <Text style={{ fontSize: 15, fontWeight: '800', color: colors.textMain }}>
              ₹{(order as any).total_amount || 0}
            </Text>
          </View>
        </View>

        {/* ── HELP AND SHARE ── */}
        <View style={styles.card}>
          <TouchableOpacity
            style={styles.linkRow}
            onPress={() => {
              try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch {}
              handleWhatsAppSupport();
            }}
          >
            <Ionicons name="logo-whatsapp" size={20} color="#25D366" />
            <View style={{ flex: 1 }}>
              <Text style={styles.linkTitle}>Need help with this order?</Text>
              <Text style={styles.linkSub}>Chat with Zappit support on WhatsApp</Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={colors.textSubtle} />
          </TouchableOpacity>
          <View style={{ height: 1, backgroundColor: colors.divider, marginVertical: spacing.md }} />
          <TouchableOpacity
            style={styles.linkRow}
            onPress={() => {
              try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch {}
              handleShareOrder();
            }}
          >
            <Ionicons name="share-social-outline" size={20} color={colors.primary} />
            <View style={{ flex: 1 }}>
              <Text style={styles.linkTitle}>Share with your roommate</Text>
              <Text style={styles.linkSub}>Send the order status on WhatsApp</Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={colors.textSubtle} />
          </TouchableOpacity>
        </View>

        {isDelivered && (
          <View style={{ flexDirection: 'row', gap: 12, marginTop: 4 }}>
            <PrimaryButton title="Reorder" icon="refresh" variant="secondary" onPress={handleReorder} style={{ flex: 1 }} />
            <PrimaryButton title="Home" icon="home" onPress={() => navigation.navigate('Main', { screen: 'Home' })} style={{ flex: 1 }} />
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgColor },
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center' },

  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  headerStore: { fontSize: 17, fontWeight: '800', color: colors.textMain },
  headerId: { fontSize: 12, color: colors.textSubtle, marginTop: 1 },

  etaCard: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.lg,
    backgroundColor: colors.cardBg, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.borderColor,
    padding: spacing.lg, marginBottom: spacing.sm,
  },
  etaRing: {
    width: 74, height: 74, borderRadius: 37, borderWidth: 3, borderColor: colors.primary,
    alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primaryGlow,
  },
  etaRingPulse: {
    position: 'absolute', width: 74, height: 74, borderRadius: 37,
    borderWidth: 2, borderColor: 'rgba(255,193,7,0.25)',
  },
  etaLabel: { fontSize: 10, fontWeight: '700', color: colors.textSubtle, letterSpacing: 0.8 },
  etaTime: { fontSize: 28, fontWeight: '800', color: colors.textMain, marginTop: 2 },
  etaDesc: { fontSize: 12, color: colors.textMuted, marginTop: 2, lineHeight: 17 },
  etaProgressBg: { height: 4, borderRadius: 2, backgroundColor: colors.raised, marginBottom: spacing.lg, overflow: 'hidden' },
  etaProgressBar: { height: 4, borderRadius: 2, backgroundColor: colors.primary },

  riderCard: {
    backgroundColor: colors.cardBg, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.borderColor,
    padding: spacing.md, marginBottom: spacing.lg,
  },
  mapBadge: {
    position: 'absolute', top: 10, left: 10, flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: 'rgba(11,19,43,0.85)', paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.full,
  },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.success },
  mapBadgeText: { fontSize: 10, fontWeight: '800', color: colors.textMain, letterSpacing: 0.5 },
  noMap: {
    flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.raised,
    borderRadius: radius.md, padding: spacing.md, marginBottom: spacing.md,
  },
  noMapText: { flex: 1, fontSize: 12, color: colors.textMuted },
  riderAvatar: {
    width: 44, height: 44, borderRadius: 22, backgroundColor: colors.warningGlow,
    alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: colors.deliveryAccent,
  },
  riderInitial: { fontSize: 18, fontWeight: '800', color: colors.deliveryAccent },
  riderName: { fontSize: 16, fontWeight: '700', color: colors.textMain },
  riderSub: { fontSize: 12, color: colors.textMuted, marginTop: 1 },
  callBtn: { width: 42, height: 42, borderRadius: 21, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  waBtn: { width: 42, height: 42, borderRadius: 21, backgroundColor: colors.raised, alignItems: 'center', justifyContent: 'center' },

  otpCard: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    backgroundColor: colors.primaryGlow, borderRadius: radius.lg,
    borderWidth: 1.5, borderColor: 'rgba(255,193,7,0.45)', borderStyle: 'dashed',
    padding: spacing.lg, marginBottom: spacing.lg,
  },
  otpCardTitle: { fontSize: 14, fontWeight: '800', color: colors.primary },
  otpCardSubtitle: { fontSize: 12, color: colors.textMuted, marginTop: 4, lineHeight: 17 },
  otpValue: { fontSize: 34, fontWeight: '800', color: colors.primary, letterSpacing: 6 },

  card: {
    backgroundColor: colors.cardBg, borderRadius: radius.lg,
    borderWidth: 1, borderColor: colors.borderColor,
    padding: spacing.lg, marginBottom: spacing.lg,
  },
  cardTitle: { fontSize: 15, fontWeight: '700', color: colors.textMain, marginBottom: spacing.md },

  stepDot: {
    width: 26, height: 26, borderRadius: 13, borderWidth: 2, borderColor: colors.borderStrong,
    backgroundColor: colors.bgColor, alignItems: 'center', justifyContent: 'center',
  },
  connector: { width: 2, flex: 1, minHeight: 18, marginTop: 2 },
  stepLabel: { fontSize: 14, fontWeight: '600', color: colors.textSubtle },
  stepDesc: { fontSize: 12, color: colors.textMuted, marginTop: 3 },
  stepTimestamp: { fontSize: 12, color: colors.textSubtle, fontWeight: '600' },

  itemRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 },

  linkRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  linkTitle: { fontSize: 14, fontWeight: '700', color: colors.textMain },
  linkSub: { fontSize: 12, color: colors.textMuted, marginTop: 1 },

  rateTitle: { fontSize: 18, fontWeight: '800', color: colors.textMain, textAlign: 'center' },
  rateSub: { fontSize: 13, color: colors.textMuted, textAlign: 'center', marginTop: 4, marginBottom: 16 },
  rateWord: { fontSize: 13, fontWeight: '700', color: colors.primary, textAlign: 'center', marginBottom: 14 },
  ratingTag: {
    paddingHorizontal: 12, paddingVertical: 7, borderRadius: radius.full,
    backgroundColor: colors.raised, borderWidth: 1, borderColor: colors.borderColor,
  },
  ratingTagActive: { backgroundColor: colors.primaryGlow, borderColor: colors.primary },
  ratingTagText: { fontSize: 12, fontWeight: '600', color: colors.textMuted },
  ratingTagTextActive: { color: colors.primary },
  ratingInput: {
    backgroundColor: colors.raised, borderRadius: radius.md, borderWidth: 1, borderColor: colors.borderColor,
    paddingHorizontal: spacing.md, paddingVertical: 12, color: colors.textMain, fontSize: 14, marginBottom: spacing.md,
  },
});

export default OrderTrackerScreen;
