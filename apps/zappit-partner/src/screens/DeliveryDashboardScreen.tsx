import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { View, StyleSheet, ScrollView, TouchableOpacity, FlatList, ActivityIndicator, Alert, Modal, RefreshControl, Linking } from 'react-native';
import { Text } from '../components/ui/Text';
import { TextInput } from '../components/ui/TextInput';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { ordersApi } from '../api/orders';
import { useAuthStore } from '../store/authStore';
import { colors } from '../theme/colors';
import { typography, spacing, radius } from '../theme/typography';
import { Order } from '../types';
import { playOrderAlert } from '../utils/notifications';
import { showToast } from '../store/toastStore';
import { useRiderLocation } from '../hooks/useRiderLocation';
import { StatusPill } from '../components/ui/kit';

const TABS = [
  { key: 'new', label: 'Ready Pickup', icon: 'cube-outline' as const },
  { key: 'active', label: 'En Route', icon: 'bicycle-outline' as const },
  { key: 'completed', label: 'Delivered', icon: 'checkmark-done-circle-outline' as const },
];

const DEFAULT_PAYOUT = 10; // used until the server sends the configured payout

const DeliveryDashboardScreen = () => {
  const profile = useAuthStore(s => s.profile);
  const logout = useAuthStore(s => s.logout);

  const [orders, setOrders] = useState<any[]>([]);
  const [activeTab, setActiveTab] = useState('new');
  const [navTab, setNavTab] = useState<'trips' | 'earnings' | 'profile'>('trips');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Rider duty & search
  const [isOnDuty, setIsOnDuty] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [completedFilter, setCompletedFilter] = useState<'today' | 'all'>('today');
  const [selectedBlockFilter, setSelectedBlockFilter] = useState<string>('All');
  const [batchingPickup, setBatchingPickup] = useState(false);

  // OTP Verification state
  const [otpPromptId, setOtpPromptId] = useState<string | null>(null);
  const [otpInput, setOtpInput] = useState('');
  const [verifyingOtp, setVerifyingOtp] = useState(false);

  const prevPickupCount = useRef(-1);

  // Server-computed rider metrics (own trips only, dated by delivery time, IST days)
  const [statsToday, setStatsToday] = useState<any>(null);
  const [statsAll, setStatsAll] = useState<any>(null);
  const fetchStats = useCallback(async () => {
    try {
      const [t, a] = await Promise.all([ordersApi.getDeliveryStats('today'), ordersApi.getDeliveryStats('all')]);
      if (t?.success) setStatsToday(t);
      if (a?.success) setStatsAll(a);
    } catch (err) {
      console.error('Failed to fetch rider stats:', err);
    }
  }, []);
  useEffect(() => {
    fetchStats();
    const iv = setInterval(fetchStats, 30000);
    return () => clearInterval(iv);
  }, [fetchStats]);

  const fetchOrders = useCallback(async () => {
    try {
      const res = await ordersApi.getOrders();
      if (res.success) {
        setOrders(res.orders || []);

        // Alert on new ready pickup orders
        const pickupOrders = (res.orders || []).filter(
          (o: any) => o.order_status === 'ready' || o.order_status === 'out_for_delivery'
        );
        if (pickupOrders.length > prevPickupCount.current && prevPickupCount.current !== -1) {
          playOrderAlert('New delivery ready', 'An order is ready for pickup at store. Check "Ready Pickup" tab.');
          showToast('New Pickup Ready! Order waiting at store.', 'info');
        }
        prevPickupCount.current = pickupOrders.length;
      }
    } catch (err) {
      console.error('Failed to fetch delivery orders:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchOrders();
    const interval = setInterval(fetchOrders, 10000);
    return () => clearInterval(interval);
  }, [fetchOrders]);

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([fetchOrders(), fetchStats()]);
    setRefreshing(false);
  };

  // ── Helpers ──
  const getDateObj = (val: any): Date => {
    if (!val) return new Date(0);
    if (val.toDate) return val.toDate();
    return new Date(val);
  };

  const isToday = (dateVal: any): boolean => {
    const d = getDateObj(dateVal);
    const now = new Date();
    return d.getDate() === now.getDate() &&
      d.getMonth() === now.getMonth() &&
      d.getFullYear() === now.getFullYear();
  };

  const getTimeAgo = (dateVal: any): string => {
    const diffMs = Math.max(0, Date.now() - getDateObj(dateVal).getTime());
    const mins = Math.floor(diffMs / 60000);
    if (mins < 1) return 'Just now';
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    return `${Math.floor(hours / 24)}d ago`;
  };

  const getItems = (items: any) => {
    if (!items) return [];
    if (Array.isArray(items)) return items;
    return Object.entries(items).map(([id, qty]) => ({ id, name: id, qty, price: 0 }));
  };

  // ── Metrics & Tabs ──
  const sortedByTime = (list: any[]) =>
    [...list].sort((a, b) => getDateObj(b.created_at).getTime() - getDateObj(a.created_at).getTime());

  const myUid = (profile as any)?.uid;
  const PAYOUT_PER_DELIVERY = Number(statsToday?.payoutPerDelivery ?? statsAll?.payoutPerDelivery ?? DEFAULT_PAYOUT);
  // Waiting at stores: ready, or handed over by the store but not yet claimed by a rider
  const newOrders = sortedByTime(orders.filter(o => o.order_status === 'ready' || (o.order_status === 'out_for_delivery' && !o.picked_up_by)));
  // My trips: orders I picked up (older orders without a rider recorded still show to everyone)
  const isMine = (o: any) => !o.picked_up_by || o.picked_up_by === myUid;
  const activeOrders = sortedByTime(orders.filter(o =>
    (o.order_status === 'picked_up' || (o.order_status === 'out_for_delivery' && o.picked_up_by)) && isMine(o)));
  const allCompletedOrders = sortedByTime(orders.filter(o =>
    ['delivered', 'completed'].includes(o.order_status) && (o.delivered_by === myUid || o.picked_up_by === myUid)));

  const todayCompletedOrders = allCompletedOrders.filter(o => isToday(o.delivered_at || o.created_at));
  const todayTrips = statsToday ? statsToday.trips : todayCompletedOrders.length;
  const todayEarnings = statsToday ? statsToday.payout : todayTrips * PAYOUT_PER_DELIVERY;
  const lifetimeTrips = statsAll ? statsAll.trips : allCompletedOrders.length;
  const lifetimeEarnings = statsAll ? statsAll.payout : lifetimeTrips * PAYOUT_PER_DELIVERY;

  const locationStatus = useRiderLocation(isOnDuty && activeOrders.length > 0);

  const displayCompletedOrders = completedFilter === 'today' ? todayCompletedOrders : allCompletedOrders;

  const tabOrders = activeTab === 'new' ? newOrders
    : activeTab === 'active' ? activeOrders
    : displayCompletedOrders;

  const tabCounts: Record<string, number> = {
    new: newOrders.length,
    active: activeOrders.length,
    completed: completedFilter === 'today' ? todayCompletedOrders.length : allCompletedOrders.length,
  };

  // Extract hostel block name from delivery address
  const extractBlockName = (order: any): string => {
    const raw = String(order.address || order.delivery_address || '').trim();
    if (!raw) return 'Campus';
    const firstPart = raw.split(',')[0].trim();
    return firstPart || 'Campus';
  };

  // Group available blocks for current tab
  const availableBlocks = useMemo(() => {
    const counts: Record<string, number> = {};
    tabOrders.forEach(o => {
      const b = extractBlockName(o);
      counts[b] = (counts[b] || 0) + 1;
    });
    return Object.entries(counts).map(([name, count]) => ({ name, count }));
  }, [tabOrders]);

  // Filter by block and search query
  const filteredOrders = tabOrders.filter(o => {
    if (selectedBlockFilter !== 'All' && extractBlockName(o) !== selectedBlockFilter) {
      return false;
    }
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase().trim();
    const id = String(o.id || o._id || '').toLowerCase();
    const store = String(o.store_name || '').toLowerCase();
    const student = String(o.user_name || '').toLowerCase();
    const phone = String(o.user_phone || '');
    const addr = String(o.address || o.delivery_address || '').toLowerCase();
    return id.includes(q) || store.includes(q) || student.includes(q) || phone.includes(q) || addr.includes(q);
  });

  // Batch pick up all orders for a hostel block in 1 tap
  const handleBatchPickUpBlock = async (blockName: string) => {
    const ordersToPickUp = newOrders.filter(o => extractBlockName(o) === blockName);
    if (ordersToPickUp.length === 0) return;

    Alert.alert(
      'Batch Pick Up Packages',
      `Pick up all ${ordersToPickUp.length} orders heading to ${blockName}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: `Pick Up (${ordersToPickUp.length})`,
          style: 'default',
          onPress: async () => {
            setBatchingPickup(true);
            try {
              await Promise.all(
                ordersToPickUp.map(async (ord) => {
                  const oId = ord.id || ord._id;
                  await ordersApi.updateOrderStatus(oId, 'picked_up');
                  await ordersApi.sendStatusNotification(oId, 'picked_up');
                })
              );
              showToast(`Picked up ${ordersToPickUp.length} orders for ${blockName}.`, 'success');
              fetchOrders();
            } catch {
              showToast('Batch Error: Some orders failed to update.', 'error');
              fetchOrders();
            } finally {
              setBatchingPickup(false);
            }
          },
        },
      ]
    );
  };

  // ── Actions ──
  const updateOrderStatus = async (orderId: string, status: string) => {
    // Optimistic update
    setOrders(prev => prev.map(o => (o.id === orderId || o._id === orderId) ? { ...o, order_status: status } : o));
    try {
      await ordersApi.updateOrderStatus(orderId, status);
      await ordersApi.sendStatusNotification(orderId, status);
      fetchOrders();
    } catch {
      Alert.alert('Error', 'Failed to update delivery status');
      fetchOrders();
    }
  };

  const handleMarkDelivered = (order: any) => {
    setOtpPromptId(order.id || order._id);
    setOtpInput('');
  };

  const verifyOtpAndDeliver = async () => {
    if (!otpPromptId) return;
    if (!otpInput.trim() || otpInput.trim().length !== 4) {
      Alert.alert('PIN Required', 'Please enter the 4-digit PIN provided by the student.');
      return;
    }
    setVerifyingOtp(true);
    try {
      const res = await ordersApi.verifyOtp(otpPromptId, otpInput.trim());
      if (res.success) {
        setOtpPromptId(null);
        setOtpInput('');
        showToast(`Delivery confirmed. ₹${PAYOUT_PER_DELIVERY} payout recorded.`, 'success');
        fetchOrders();
        fetchStats();
      } else {
        Alert.alert('PIN Mismatch', res.error || 'Invalid 4-digit PIN. Please verify with the customer.');
      }
    } catch (err: any) {
      Alert.alert('Error', err.response?.data?.error || 'Invalid PIN. Please check with customer.');
    } finally {
      setVerifyingOtp(false);
    }
  };

  const manualConfirmBypass = (orderId: string) => {
    Alert.alert(
      'Manual Completion',
      'Use this only if the student did not receive their PIN or has no network. Confirm delivery?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Confirm Delivery',
          style: 'default',
          onPress: async () => {
            setOtpPromptId(null);
            await updateOrderStatus(orderId, 'delivered');
          },
        },
      ]
    );
  };

  const openMapsNavigation = (address: string) => {
    if (!address) {
      Alert.alert('No Address', 'No delivery address recorded for this order.');
      return;
    }
    const query = encodeURIComponent(address);
    const url = `https://www.google.com/maps/search/?api=1&query=${query}`;
    Linking.openURL(url).catch(() => {
      Alert.alert('Map Error', 'Could not open maps application.');
    });
  };

  const exportToExcel = async () => {
    if (allCompletedOrders.length === 0) {
      Alert.alert('No Data', 'There are no completed trips to export.');
      return;
    }
    try {
      const headerString = 'Order ID,Date,Store,Customer Name,Phone,Delivery Address,Payout (INR)\n';
      const rowString = allCompletedOrders.map(order => {
        const orderId = order.id || order._id || '';
        const dateStr = getDateObj(order.created_at).toLocaleString();
        const storeName = (order.store_name || 'Store').replace(/"/g, '""');
        const cName = (order.user_name || 'Student').replace(/"/g, '""');
        const cPhone = order.user_phone || '';
        const addr = (order.address || order.delivery_address || 'Campus').replace(/"/g, '""');
        return `"${orderId}","${dateStr}","${storeName}","${cName}","${cPhone}","${addr}",${PAYOUT_PER_DELIVERY}`;
      }).join('\n');

      const totalPayout = allCompletedOrders.length * PAYOUT_PER_DELIVERY;
      const csvString = `${headerString}${rowString}\nTOTAL EARNINGS,,,,,,₹${totalPayout}`;

      try {
        const FS = require('expo-file-system');
        const Share = require('expo-sharing');
        if (FS?.documentDirectory) {
          const fileName = `rider_payouts_${Date.now()}.csv`;
          const fileUri = FS.documentDirectory + fileName;
          await FS.writeAsStringAsync(fileUri, csvString, { encoding: FS.EncodingType.UTF8 });
          if (await Share.isAvailableAsync()) {
            await Share.shareAsync(fileUri, {
              mimeType: 'text/csv',
              dialogTitle: 'Save or Share Rider Payout CSV',
            });
            return;
          }
        }
      } catch (_) {}

      const { Share } = require('react-native');
      await Share.share({
        title: `Rider Payout Report (${allCompletedOrders.length} trips - ₹${totalPayout})`,
        message: csvString,
      });
    } catch (error: any) {
      console.error('Export error:', error);
      Alert.alert('Export Failed', error?.message || 'Could not export delivery data.');
    }
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
          <ActivityIndicator size="large" color={colors.deliveryAccent} />
        </View>
      </SafeAreaView>
    );
  }

  const blockCounts = newOrders.reduce((acc: Record<string, number>, o) => {
    const b = extractBlockName(o); acc[b] = (acc[b] || 0) + 1; return acc;
  }, {});
  const blocks = Object.entries(blockCounts);
  const pickupList = selectedBlockFilter === 'All' ? newOrders : newOrders.filter(o => extractBlockName(o) === selectedBlockFilter);
  const firstName = String((profile as any)?.name || '').trim().split(' ')[0];
  const inr = (n: any) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;

  const renderTripCard = (order: any) => {
    const orderId = order.id || order._id;
    const dest = order.address || order.delivery_address || 'Campus';
    const items = getItems(order.items);
    return (
      <View key={orderId} style={styles.tripCard}>
        <View style={styles.rowBetween}>
          <Text style={styles.tripId}>#{String(orderId).slice(-6).toUpperCase()}</Text>
          <StatusPill status="out_for_delivery" label="Out for delivery" />
        </View>
        <View style={{ flexDirection: 'row', gap: 12 }}>
          <View style={{ alignItems: 'center', paddingTop: 4 }}>
            <View style={styles.routeFrom} />
            <View style={styles.routeLine} />
            <View style={styles.routeTo} />
          </View>
          <View style={{ flex: 1, gap: 18 }}>
            <View>
              <Text style={styles.routeLabel}>Picked up from</Text>
              <Text style={styles.routeValue}>{order.store_name || 'Campus store'}</Text>
            </View>
            <View>
              <Text style={styles.routeLabel}>Deliver to</Text>
              <Text style={styles.routeValue}>{[order.user_name, dest].filter(Boolean).join(' · ')}</Text>
            </View>
          </View>
        </View>
        <Text style={styles.tripItems} numberOfLines={2}>
          {items.map((it: any) => `${it.qty || it.quantity || 1}× ${it.name || 'Item'}`).join(', ')}
        </Text>
        {order.additional_note ? <Text style={styles.tripNote}>Note: {order.additional_note}</Text> : null}
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <TouchableOpacity
            style={[styles.ghostBtn, !order.user_phone && { opacity: 0.4 }]}
            disabled={!order.user_phone}
            onPress={() => Linking.openURL(`tel:${order.user_phone}`)}
          >
            <Ionicons name="call-outline" size={18} color={colors.textMain} />
            <Text style={styles.ghostBtnText}>Call</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.ghostBtn} onPress={() => openMapsNavigation(dest)}>
            <Ionicons name="navigate-outline" size={18} color={colors.textMain} />
            <Text style={styles.ghostBtnText}>Directions</Text>
          </TouchableOpacity>
        </View>
        <TouchableOpacity
          style={styles.pinBtn}
          onPress={() => {
            try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch {}
            handleMarkDelivered(order);
          }}
        >
          <Text style={styles.pinBtnText}>Enter student PIN to deliver</Text>
        </TouchableOpacity>
      </View>
    );
  };

  const renderPickupRow = (order: any) => {
    const orderId = order.id || order._id;
    const items = getItems(order.items);
    return (
      <View key={orderId} style={styles.pickupRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.pickupTitle} numberOfLines={1}>#{String(orderId).slice(-6).toUpperCase()} · {order.store_name || 'Store'}</Text>
          <Text style={styles.pickupSub} numberOfLines={1}>
            To {extractBlockName(order)} · {items.length} item{items.length === 1 ? '' : 's'} · {getTimeAgo(order.ready_at || order.created_at)}
          </Text>
        </View>
        <TouchableOpacity
          style={styles.pickupBtn}
          onPress={() => {
            try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch {}
            updateOrderStatus(orderId, 'picked_up');
          }}
        >
          <Text style={styles.pickupBtnText}>Pick up</Text>
        </TouchableOpacity>
      </View>
    );
  };

  const NAV = [
    { key: 'trips', label: 'Trips', icon: 'bicycle-outline' as const, on: 'bicycle' as const },
    { key: 'earnings', label: 'Earnings', icon: 'wallet-outline' as const, on: 'wallet' as const },
    { key: 'profile', label: 'Profile', icon: 'person-outline' as const, on: 'person' as const },
  ];

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <View style={styles.accentStrip} />

      {navTab === 'trips' && (
        <ScrollView
          contentContainerStyle={{ paddingBottom: 24 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.deliveryAccent} />}
        >
          <View style={styles.headerBlock}>
            <View style={styles.rowBetween}>
              <View style={{ flex: 1 }}>
                <Text style={styles.roleLabel}>Delivery partner</Text>
                <Text style={styles.title} numberOfLines={1}>{firstName ? `Hi, ${firstName}` : 'Hi there'}</Text>
              </View>
              <TouchableOpacity
                onPress={() => setIsOnDuty(!isOnDuty)}
                accessibilityRole="switch"
                accessibilityState={{ checked: isOnDuty }}
                style={[styles.dutyToggle, isOnDuty ? styles.dutyOn : styles.dutyOff]}
              >
                <View style={[styles.dutyDot, { backgroundColor: isOnDuty ? colors.success : colors.errorText }]} />
                <Text style={[styles.dutyToggleText, { color: isOnDuty ? colors.success : colors.errorText }]}>{isOnDuty ? 'On duty' : 'Off duty'}</Text>
              </TouchableOpacity>
            </View>
            <View style={styles.tiles}>
              <View style={styles.tile}>
                <Text style={styles.tileLabel}>Today's payout</Text>
                <Text style={styles.tileValue}>{inr(todayEarnings)}</Text>
              </View>
              <View style={styles.tile}>
                <Text style={styles.tileLabel}>Active</Text>
                <Text style={styles.tileValue}>{activeOrders.length}</Text>
              </View>
              <View style={styles.tile}>
                <Text style={styles.tileLabel}>To pick up</Text>
                <Text style={styles.tileValue}>{newOrders.length}</Text>
              </View>
            </View>
            {activeOrders.length > 0 ? (
              <View style={styles.locLine}>
                <Ionicons
                  name={locationStatus === 'sharing' ? 'navigate' : 'navigate-outline'}
                  size={14}
                  color={locationStatus === 'sharing' ? colors.success : colors.warning}
                />
                <Text style={[styles.locText, { color: locationStatus === 'sharing' ? colors.success : colors.warning }]}>
                  {locationStatus === 'sharing' ? 'Sharing your location with the customer'
                    : locationStatus === 'denied' ? 'Location is off. Allow it so students can see you coming.'
                    : !isOnDuty ? 'Off duty: location not shared' : 'Starting location sharing…'}
                </Text>
              </View>
            ) : null}
          </View>

          <View style={{ paddingHorizontal: 20, gap: 12 }}>
            {activeOrders.length > 0 ? (
              <>
                <Text style={styles.sectionTitle}>Current trip{activeOrders.length > 1 ? `s · ${activeOrders.length}` : ''}</Text>
                {activeOrders.map(renderTripCard)}
              </>
            ) : null}

            <View style={[styles.rowBetween, { marginTop: 8 }]}>
              <Text style={styles.sectionTitle}>Ready for pickup</Text>
              {newOrders.length > 0 ? <Text style={styles.sectionCount}>{newOrders.length}</Text> : null}
            </View>
            {blocks.length > 1 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                {[['All', newOrders.length] as [string, number], ...blocks].map(([name, count]) => {
                  const on = selectedBlockFilter === name;
                  return (
                    <TouchableOpacity key={name} onPress={() => setSelectedBlockFilter(name)} style={[styles.chip, on && styles.chipActive]}>
                      <Text style={[styles.chipText, on && styles.chipTextActive]}>{name} · {count}</Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            ) : null}
            {selectedBlockFilter !== 'All' && pickupList.length > 1 ? (
              <TouchableOpacity style={styles.batchBtn} onPress={() => handleBatchPickUpBlock(selectedBlockFilter)} disabled={batchingPickup}>
                {batchingPickup ? <ActivityIndicator color={colors.onPrimary} size="small" /> : (
                  <Text style={styles.batchBtnText}>Pick up all {pickupList.length} for {selectedBlockFilter}</Text>
                )}
              </TouchableOpacity>
            ) : null}
            {pickupList.map(renderPickupRow)}
            {newOrders.length === 0 && activeOrders.length === 0 ? (
              <View style={styles.emptyState}>
                <Ionicons name="bicycle-outline" size={44} color={colors.textSubtle} style={{ marginBottom: 8 }} />
                <Text style={styles.emptyTitle}>No orders to pick up</Text>
                <Text style={styles.emptyText}>When a store marks an order ready, it shows up here with a sound.</Text>
              </View>
            ) : null}
          </View>
        </ScrollView>
      )}

      {navTab === 'earnings' && (
        <View style={{ flex: 1 }}>
          <View style={styles.headerBlock}>
            <Text style={styles.title}>Earnings</Text>
            <View style={styles.tiles}>
              <View style={styles.tile}>
                <Text style={styles.tileLabel}>Today</Text>
                <Text style={styles.tileValue}>{inr(todayEarnings)}</Text>
                <Text style={styles.tileSub}>{todayTrips} trips</Text>
              </View>
              <View style={styles.tile}>
                <Text style={styles.tileLabel}>All time</Text>
                <Text style={styles.tileValue}>{inr(lifetimeEarnings)}</Text>
                <Text style={styles.tileSub}>{lifetimeTrips} trips</Text>
              </View>
              <View style={styles.tile}>
                <Text style={styles.tileLabel}>Avg ride</Text>
                <Text style={styles.tileValue}>{statsToday?.avgRideMins != null ? `${statsToday.avgRideMins}m` : statsAll?.avgRideMins != null ? `${statsAll.avgRideMins}m` : '–'}</Text>
                <Text style={styles.tileSub}>{statsToday?.avgRideMins != null ? 'today' : 'all time'}</Text>
              </View>
            </View>
            <Text style={styles.helpText}>₹{PAYOUT_PER_DELIVERY} per delivery. Trips count on the day you deliver them.</Text>
            <View style={styles.rowBetween}>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {(['today', 'all'] as const).map(k => (
                  <TouchableOpacity key={k} onPress={() => setCompletedFilter(k)} style={[styles.chip, completedFilter === k && styles.chipActive]}>
                    <Text style={[styles.chipText, completedFilter === k && styles.chipTextActive]}>{k === 'today' ? 'Today' : 'All time'}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <TouchableOpacity onPress={exportToExcel} style={styles.exportBtn}>
                <Ionicons name="download-outline" size={15} color={colors.textMain} />
                <Text style={styles.exportBtnText}>Export</Text>
              </TouchableOpacity>
            </View>
          </View>
          <FlatList
            data={displayCompletedOrders}
            keyExtractor={item => item.id || item._id}
            contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24 }}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.deliveryAccent} />}
            renderItem={({ item: o }) => (
              <View style={styles.doneRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.pickupTitle} numberOfLines={1}>#{String(o.id || o._id).slice(-6).toUpperCase()} · {o.store_name || 'Store'}</Text>
                  <Text style={styles.pickupSub} numberOfLines={1}>
                    {extractBlockName(o)} · {getDateObj(o.delivered_at || o.created_at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                  </Text>
                </View>
                <Text style={styles.doneEarn}>+₹{PAYOUT_PER_DELIVERY}</Text>
              </View>
            )}
            ListEmptyComponent={
              <View style={styles.emptyState}>
                <Ionicons name="wallet-outline" size={40} color={colors.textSubtle} style={{ marginBottom: 8 }} />
                <Text style={styles.emptyTitle}>No deliveries {completedFilter === 'today' ? 'today' : 'yet'}</Text>
              </View>
            }
          />
        </View>
      )}

      {navTab === 'profile' && (
        <ScrollView contentContainerStyle={{ padding: 20, paddingTop: 18, gap: 14 }}>
          <Text style={styles.title}>Profile</Text>
          <View style={styles.profileCard}>
            <View style={styles.avatar}><Text style={styles.avatarText}>{(firstName || 'R').charAt(0).toUpperCase()}</Text></View>
            <View style={{ flex: 1 }}>
              <Text style={styles.routeValue}>{(profile as any)?.name || 'Rider'}</Text>
              <Text style={styles.pickupSub}>{(profile as any)?.email || ''}</Text>
            </View>
          </View>
          <View style={styles.profileCard}>
            <Ionicons name="navigate-outline" size={20} color={colors.deliveryAccent} />
            <Text style={[styles.helpText, { flex: 1 }]}>
              While you're on duty with an order on the way, Zappit shares your location with that customer about every 15 seconds. It stops when the order is delivered or the app is closed.
            </Text>
          </View>
          <TouchableOpacity
            onPress={() => Alert.alert('Sign out', 'Are you sure?', [{ text: 'Cancel', style: 'cancel' }, { text: 'Sign out', style: 'destructive', onPress: logout }])}
            style={styles.signOutBtn}
          >
            <Ionicons name="log-out-outline" size={18} color={colors.errorText} />
            <Text style={styles.signOutText}>Sign out</Text>
          </TouchableOpacity>
        </ScrollView>
      )}

      <View style={styles.bottomNav}>
        {NAV.map(n => {
          const on = navTab === n.key;
          return (
            <TouchableOpacity key={n.key} style={styles.navItem} onPress={() => { try { Haptics.selectionAsync(); } catch {} setNavTab(n.key as any); }}>
              <View>
                <Ionicons name={on ? n.on : n.icon} size={22} color={on ? colors.primary : colors.textMuted} />
                {n.key === 'trips' && newOrders.length > 0 ? <View style={styles.navBadge}><Text style={styles.navBadgeText}>{newOrders.length}</Text></View> : null}
              </View>
              <Text style={[styles.navLabel, on && { color: colors.primary, fontWeight: '700' }]}>{n.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* ── PIN / OTP VERIFICATION MODAL ── */}
      <Modal visible={!!otpPromptId} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Enter the student's PIN</Text>
            <Text style={styles.modalDesc}>
              Ask the student for the 4-digit PIN in their app. It confirms the delivery and adds ₹{PAYOUT_PER_DELIVERY} to your payout.
            </Text>

            <TextInput
              style={styles.otpInput}
              value={otpInput}
              onChangeText={(t) => setOtpInput(t.replace(/\D/g, '').slice(0, 4))}
              placeholder="••••"
              keyboardType="number-pad"
              maxLength={4}
              placeholderTextColor={colors.textMuted}
              autoFocus
            />

            <View style={{ flexDirection: 'row', gap: 12 }}>
              <TouchableOpacity
                style={[styles.modalBtn, { backgroundColor: colors.raised, flex: 1 }]}
                onPress={() => setOtpPromptId(null)}
              >
                <Text style={{ color: colors.textMain, fontWeight: '700' }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalBtn, { backgroundColor: colors.primary, flex: 1 }]}
                onPress={verifyOtpAndDeliver}
                disabled={verifyingOtp}
              >
                {verifyingOtp ? (
                  <ActivityIndicator color={colors.onPrimary} />
                ) : (
                  <Text style={{ color: colors.onPrimary, fontWeight: '800' }}>Confirm delivery</Text>
                )}
              </TouchableOpacity>
            </View>

            {/* Manual Emergency Bypass Button */}
            {otpPromptId && (
              <TouchableOpacity
                style={styles.bypassBtn}
                onPress={() => manualConfirmBypass(otpPromptId)}
              >
                <Text style={styles.bypassBtnText}>Student can't see the PIN? Complete manually</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  accentStrip: { height: 3, backgroundColor: colors.deliveryAccent },
  headerBlock: { paddingHorizontal: 20, paddingTop: 18, paddingBottom: 16, gap: 14 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  roleLabel: { fontSize: 12, fontWeight: '600', color: colors.warning, letterSpacing: 0.4 },
  title: { fontSize: 22, fontWeight: '800', color: colors.textMain, letterSpacing: -0.4 },
  dutyOn: { backgroundColor: colors.successGlow, borderColor: 'rgba(52,211,153,0.4)' },
  dutyOff: { backgroundColor: colors.errorGlow, borderColor: 'rgba(248,113,113,0.4)' },
  tiles: { flexDirection: 'row', gap: 8 },
  tile: { flex: 1, padding: 12, borderRadius: 14, backgroundColor: colors.cardBg, gap: 4 },
  tileLabel: { fontSize: 12, fontWeight: '600', color: colors.textMuted },
  tileValue: { fontSize: 20, fontWeight: '800', color: colors.textMain },
  tileSub: { fontSize: 11, color: colors.textSubtle },
  locLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  locText: { flex: 1, fontSize: 12, fontWeight: '600' },
  sectionTitle: { fontSize: 18, fontWeight: '700', color: colors.textMain },
  sectionCount: { fontSize: 14, fontWeight: '700', color: colors.primary },
  tripCard: { borderRadius: 20, backgroundColor: colors.cardBg, borderWidth: 1, borderColor: colors.borderStrong, padding: 18, gap: 16 },
  tripId: { fontSize: 17, fontWeight: '800', color: colors.textMain },
  routeFrom: { width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: colors.textMuted },
  routeLine: { width: 2, flex: 1, backgroundColor: colors.borderStrong, marginVertical: 4 },
  routeTo: { width: 12, height: 12, borderRadius: 6, backgroundColor: colors.primary },
  routeLabel: { fontSize: 12, fontWeight: '600', color: colors.textMuted },
  routeValue: { fontSize: 15, fontWeight: '700', color: colors.textMain, marginTop: 2 },
  tripItems: { fontSize: 13, color: colors.textMuted, lineHeight: 18 },
  tripNote: { fontSize: 13, color: '#FFE08A', backgroundColor: 'rgba(255,193,7,0.1)', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  ghostBtn: { flex: 1, height: 44, borderRadius: 12, backgroundColor: colors.raised, borderWidth: 1, borderColor: colors.borderStrong, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  ghostBtnText: { fontSize: 14, fontWeight: '600', color: colors.textMain },
  pinBtn: { height: 52, borderRadius: 14, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  pinBtnText: { fontSize: 16, fontWeight: '800', color: colors.onPrimary },
  pickupRow: { borderRadius: 18, backgroundColor: colors.cardBg, borderWidth: 1, borderColor: colors.divider, paddingVertical: 14, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 },
  pickupTitle: { fontSize: 15, fontWeight: '700', color: colors.textMain },
  pickupSub: { fontSize: 13, color: colors.textMuted, marginTop: 2 },
  pickupBtn: { height: 40, paddingHorizontal: 16, borderRadius: 12, borderWidth: 1, borderColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  pickupBtnText: { fontSize: 14, fontWeight: '700', color: colors.primary },
  batchBtn: { height: 44, borderRadius: 12, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  batchBtnText: { fontSize: 14, fontWeight: '800', color: colors.onPrimary },
  helpText: { fontSize: 13, color: colors.textMuted, lineHeight: 18 },
  exportBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, height: 34, borderRadius: 10, backgroundColor: colors.raised },
  exportBtnText: { fontSize: 13, fontWeight: '600', color: colors.textMain },
  doneRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: colors.divider },
  doneEarn: { fontSize: 15, fontWeight: '800', color: colors.success },
  profileCard: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16, borderRadius: 18, backgroundColor: colors.cardBg },
  avatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.warningGlow, borderWidth: 1.5, borderColor: colors.deliveryAccent, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 20, fontWeight: '800', color: colors.deliveryAccent },
  signOutBtn: { height: 48, borderRadius: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: colors.errorGlow },
  signOutText: { fontSize: 15, fontWeight: '700', color: colors.errorText },
  bottomNav: { flexDirection: 'row', backgroundColor: colors.navBg, borderTopWidth: 1, borderTopColor: colors.divider, paddingTop: 10, paddingBottom: 8 },
  navItem: { flex: 1, alignItems: 'center', gap: 4 },
  navLabel: { fontSize: 12, fontWeight: '600', color: colors.textMuted },
  navBadge: { position: 'absolute', top: -4, right: -10, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: colors.error, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  navBadgeText: { fontSize: 10, fontWeight: '800', color: '#FFFFFF' },

  container: { flex: 1, backgroundColor: colors.bgColor },

  // Top Bar
  topBar: {
    borderTopWidth: 3,
    borderTopColor: colors.deliveryAccent,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderColor,
  },
  topBarSubtitle: { fontSize: 11, color: colors.deliveryAccent, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.8 },
  topBarTitle: { ...typography.h2, color: colors.textMain },
  dutyToggle: { height: 40, flexDirection: 'row', alignItems: 'center', paddingLeft: 10, paddingRight: 14, borderRadius: 20, borderWidth: 1, gap: 8 },
  dutyDot: { width: 10, height: 10, borderRadius: 5 },
  dutyToggleText: { fontWeight: '700', fontSize: 14 },
  logoutBtn: { padding: 8 },

  // Metrics Banner
  metricsRow: { flexDirection: 'row', padding: spacing.md, gap: 8 },
  metricCard: {
    flex: 1,
    backgroundColor: colors.cardBg,
    borderRadius: radius.md,
    padding: 10,
    borderWidth: 1,
    borderColor: colors.borderColor,
  },
  metricValue: { fontSize: 18, fontWeight: '800', color: colors.textMain, marginTop: 2 },
  metricLabel: { fontSize: 9, color: colors.textMuted, fontWeight: '700', textTransform: 'uppercase' },
  metricSub: { fontSize: 10, color: colors.textMuted, marginTop: 2 },

  // Tabs
  tabsContainer: { flexDirection: 'row', paddingHorizontal: spacing.md, gap: 8, marginBottom: 4 },
  tab: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.cardBg,
    borderWidth: 1,
    borderColor: colors.borderColor,
  },
  tabActive: { backgroundColor: 'rgba(245,158,11,0.15)', borderColor: colors.deliveryAccent },
  tabText: { fontSize: 13, fontWeight: '700', color: colors.textMuted },
  tabTextActive: { color: colors.deliveryAccent },

  // Search Bar
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: spacing.md,
    marginVertical: 4,
    backgroundColor: colors.cardBg,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderColor,
    paddingHorizontal: spacing.md,
  },
  searchInput: { flex: 1, height: 40, fontSize: 13, color: colors.textMain },

  // Completed Header Row
  completedHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
  },
  chip: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 20, backgroundColor: colors.cardBg, borderWidth: 1, borderColor: colors.borderColor },
  chipActive: { backgroundColor: '#FFFFFF', borderColor: '#FFFFFF' },
  chipText: { fontSize: 13, fontWeight: '600', color: colors.textMuted },
  chipTextActive: { color: colors.onPrimary, fontWeight: '700' },
  exportChip: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 14,
    backgroundColor: 'rgba(16,185,129,0.15)',
    borderWidth: 1,
    borderColor: colors.storeAccent,
  },
  exportChipText: { fontSize: 11, fontWeight: '700', color: colors.storeAccent },

  // Delivery Card
  card: {
    backgroundColor: colors.cardBg,
    borderRadius: radius.lg,
    padding: spacing.md,
    marginBottom: spacing.md,
    borderWidth: 1,
    borderColor: colors.borderColor,
  },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: spacing.sm },
  storeName: { fontSize: 15, fontWeight: '700', color: colors.textMain },
  orderIdText: { fontSize: 12, color: colors.textMuted, fontFamily: 'monospace', marginTop: 2 },
  payoutBadge: { backgroundColor: 'rgba(245,158,11,0.15)', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  payoutBadgeText: { color: colors.deliveryAccent, fontSize: 11, fontWeight: '800' },
  riderPrepBadge: { backgroundColor: 'rgba(59,130,246,0.15)', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 },
  riderPrepBadgeText: { color: '#60A5FA', fontSize: 10, fontWeight: '700' },
  timeText: { fontSize: 11, color: colors.textMuted, marginTop: 3 },

  // Address Box
  addressBox: {
    backgroundColor: 'rgba(255,255,255,0.03)',
    padding: spacing.md,
    borderRadius: radius.md,
    marginBottom: spacing.sm,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.04)',
  },
  addressLabel: { fontSize: 10, color: colors.textMuted, fontWeight: '800', textTransform: 'uppercase' },
  addressText: { fontSize: 14, color: colors.textMain, fontWeight: '700', marginTop: 4, lineHeight: 20 },
  mapsBtn: {
    backgroundColor: 'rgba(59,130,246,0.15)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(59,130,246,0.3)',
  },
  mapsBtnText: { color: '#60A5FA', fontSize: 11, fontWeight: '800' },

  // Customer Row
  customerRow: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.05)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  customerNameText: { fontSize: 13, color: colors.textMain, fontWeight: '700' },
  phoneCallBadge: {
    backgroundColor: 'rgba(16,185,129,0.15)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(16,185,129,0.3)',
  },
  phoneCallBadgeText: { fontSize: 12, color: colors.storeAccent, fontWeight: '800' },

  // Note Box
  noteBox: {
    backgroundColor: 'rgba(245,158,11,0.1)',
    borderLeftWidth: 3,
    borderLeftColor: '#F59E0B',
    padding: 6,
    borderRadius: 4,
    marginTop: 8,
  },
  noteTitle: { fontSize: 10, fontWeight: '800', color: '#F59E0B' },
  noteContent: { fontSize: 12, color: '#FDE68A', fontStyle: 'italic' },

  // Items Summary
  itemsSummary: {
    marginBottom: spacing.sm,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: colors.borderColor,
  },
  itemsTitle: { fontSize: 10, color: colors.textMuted, fontWeight: '700', marginBottom: 2 },
  itemRowText: { fontSize: 13, color: colors.textMain, paddingVertical: 1 },

  // Actions
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.borderColor,
  },
  btn: { paddingHorizontal: 20, paddingVertical: 11, borderRadius: radius.md },
  btnText: { color: '#fff', fontWeight: '800', fontSize: 14 },
  deliveredRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.borderColor,
  },
  deliveredText: { color: colors.storeAccent, fontWeight: '700', fontSize: 13 },
  deliveredEarnText: { color: colors.deliveryAccent, fontWeight: '800', fontSize: 13 },

  // Empty State
  emptyState: { alignItems: 'center', paddingVertical: 50 },
  emptyTitle: { fontSize: 16, fontWeight: '700', color: colors.textMain, marginBottom: 4 },
  emptyText: { color: colors.textMuted, fontSize: 13, textAlign: 'center', paddingHorizontal: 20 },

  // Modal
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.75)', justifyContent: 'center', padding: spacing.xl },
  modalContent: { backgroundColor: colors.cardBg, borderRadius: radius.lg, padding: spacing.xxl, borderWidth: 1, borderColor: colors.borderColor },
  modalTitle: { ...typography.h3, color: colors.textMain, marginBottom: 6, textAlign: 'center' },
  modalDesc: { color: colors.textMuted, textAlign: 'center', marginBottom: spacing.lg, fontSize: 13, lineHeight: 18 },
  otpInput: {
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderColor,
    fontSize: 32,
    fontWeight: '800',
    color: colors.textMain,
    textAlign: 'center',
    paddingVertical: spacing.md,
    marginBottom: spacing.xl,
    letterSpacing: 12,
  },
  modalBtn: { paddingVertical: 14, borderRadius: radius.md, alignItems: 'center' },
  bypassBtn: { marginTop: spacing.md, paddingVertical: 8, alignItems: 'center' },
  bypassBtnText: { color: colors.textMuted, fontSize: 12, textDecorationLine: 'underline' },

  // Block Badge in card header
  blockBadge: {
    backgroundColor: 'rgba(59, 130, 246, 0.15)',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(59, 130, 246, 0.3)',
  },
  blockBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#60A5FA',
  },

  // Block Filter Section
  blockFilterSection: {
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    backgroundColor: 'rgba(59, 130, 246, 0.05)',
    borderBottomWidth: 1,
    borderBottomColor: colors.borderColor,
  },
  blockFilterTitle: {
    fontSize: 10,
    fontWeight: '800',
    color: '#93C5FD',
    letterSpacing: 0.8,
  },
  blockChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: colors.cardBg,
    borderWidth: 1,
    borderColor: colors.borderColor,
    marginRight: 6,
  },
  blockChipActive: {
    backgroundColor: 'rgba(59, 130, 246, 0.2)',
    borderColor: '#3B82F6',
  },
  blockChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textMuted,
  },
  blockChipTextActive: {
    color: '#60A5FA',
    fontWeight: '800',
  },
  batchPickupBannerBtn: {
    marginTop: 8,
    backgroundColor: colors.deliveryAccent,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  batchPickupBannerText: {
    color: '#0B132B',
    fontWeight: '800',
    fontSize: 12,
  },
});

export default DeliveryDashboardScreen;
