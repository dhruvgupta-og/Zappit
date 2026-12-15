import React, { useState, useEffect, useMemo, useRef } from 'react';
import { View, TouchableOpacity, StyleSheet, FlatList, Image, RefreshControl, ScrollView, Dimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Text } from '../components/ui/Text';
import { TextInput } from '../components/ui/TextInput';
import { RatingBadge, EmptyState } from '../components/ui/kit';
import { storesApi } from '../api/stores';
import { useAuthStore } from '../store/authStore';
import { colors } from '../theme/colors';
import { spacing } from '../theme/typography';
import { Store, Banner } from '../types';
import { StoreCardSkeleton } from '../components/Skeleton';

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const BANNER_WIDTH = SCREEN_WIDTH - 32;
const BANNER_HEIGHT = Math.round(BANNER_WIDTH / 2.6);

// Store tags the filter chips match on
const CATEGORIES = ['All', 'Meals', 'Snacks', 'Drinks', 'Healthy'];

// "What's on your mind?" shortcuts: each opens search for that dish
const CRAVINGS: { label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { label: 'Maggi', icon: 'restaurant' },
  { label: 'Coffee', icon: 'cafe' },
  { label: 'Sandwich', icon: 'fast-food' },
  { label: 'Rolls', icon: 'nutrition' },
  { label: 'Pizza', icon: 'pizza' },
  { label: 'Chai', icon: 'cafe-outline' },
  { label: 'Biryani', icon: 'flame' },
  { label: 'Shakes', icon: 'beer' },
];

const tap = () => { try { Haptics.selectionAsync(); } catch {} };

const HomeScreen = ({ navigation }: any) => {
  const insets = useSafeAreaInsets();
  const [stores, setStores] = useState<Store[]>([]);
  const [banners, setBanners] = useState<Banner[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [activeCategory, setActiveCategory] = useState('All');
  const [openOnly, setOpenOnly] = useState(false);
  const [address, setAddress] = useState('Engineering Block A');
  const [collegeName, setCollegeName] = useState('Campus');
  const [collegeId, setCollegeId] = useState('');
  const [isEditingAddress, setIsEditingAddress] = useState(false);
  const [bannerIndex, setBannerIndex] = useState(0);
  const bannerRef = useRef<ScrollView>(null);

  const { profile } = useAuthStore();
  const activeCollegeId = profile?.college_id || collegeId;
  const activeCollegeName = profile?.college_name || profile?.college || collegeName;
  const firstName = (profile?.name || '').trim().split(' ')[0];

  const fetchData = async (showLoader = true) => {
    if (showLoader) setLoading(true);
    try {
      const [storesData, bannersData] = await Promise.all([storesApi.getAll(), storesApi.getActiveBanners()]);
      setStores(storesData);
      setBanners(bannersData);
    } catch (err) {
      console.error('Failed to fetch home data:', err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchData();
    AsyncStorage.getItem('userAddress').then((v) => v && setAddress(v));
    AsyncStorage.getItem('userCollegeName').then((v) => v && setCollegeName(v));
    AsyncStorage.getItem('userCollegeId').then((v) => v && setCollegeId(v));
  }, []);

  // Banner auto-scroll
  useEffect(() => {
    if (banners.length <= 1) return;
    const t = setInterval(() => {
      setBannerIndex((prev) => {
        const next = (prev + 1) % banners.length;
        bannerRef.current?.scrollTo({ x: next * (BANNER_WIDTH + 12), animated: true });
        return next;
      });
    }, 6000);
    return () => clearInterval(t);
  }, [banners.length]);

  const visibleStores = useMemo(() => {
    return stores
      .filter((s) => !activeCollegeId || !s.college_id || s.college_id === activeCollegeId)
      .filter((s) => activeCategory === 'All' || (s.tags || []).includes(activeCategory))
      .filter((s) => !openOnly || s.is_open)
      // Open stores first
      .sort((a, b) => Number(b.is_open) - Number(a.is_open));
  }, [stores, activeCollegeId, activeCategory, openOnly]);

  const openCount = visibleStores.filter((s) => s.is_open).length;

  const saveAddress = () => {
    setIsEditingAddress(false);
    AsyncStorage.setItem('userAddress', address);
  };

  const openSearch = (q?: string) => {
    tap();
    navigation.navigate('Search', q ? { query: q } : undefined);
  };

  const renderStoreCard = ({ item: store }: { item: Store }) => {
    const queue = store.active_orders_count ?? 0;
    return (
      <TouchableOpacity
        style={styles.storeCard}
        activeOpacity={0.9}
        onPress={() => {
          try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch {}
          navigation.navigate('StoreDetail', { storeId: store.id || store._id });
        }}
      >
        <View style={styles.storePhotoWrap}>
          {store.image ? (
            <Image source={{ uri: store.image }} style={styles.storePhoto} resizeMode="cover" />
          ) : (
            <View style={[styles.storePhoto, styles.photoFallback]}>
              <Ionicons name="storefront" size={40} color={colors.textSubtle} />
            </View>
          )}
          {!store.is_open && (
            <View style={styles.closedOverlay}>
              <Text style={styles.closedText}>Closed now</Text>
            </View>
          )}
          {store.is_open && queue > 3 && (
            <View style={styles.busyTag}>
              <Ionicons name="flame" size={13} color="#fff" />
              <Text style={styles.busyText}>Busy · {queue} in kitchen</Text>
            </View>
          )}
        </View>
        <View style={styles.storeInfo}>
          <View style={styles.storeRow}>
            <Text style={styles.storeName} numberOfLines={1}>{store.name}</Text>
            <RatingBadge rating={store.rating} count={store.rating_count} />
          </View>
          {store.tags && store.tags.length > 0 && (
            <Text style={styles.storeTags} numberOfLines={1}>{store.tags.join(' · ')}</Text>
          )}
          {store.is_open && (
            <View style={styles.etaRow}>
              <Ionicons name="flash" size={13} color={colors.primary} />
              <Text style={styles.etaText}>
                {store.delivery_time_mins ? `${store.delivery_time_mins} min` : '10–15 min'}
                {queue === 0 ? ' · no queue' : ''}
              </Text>
            </View>
          )}
        </View>
      </TouchableOpacity>
    );
  };

  const header = (
    <View>
      {/* Offer banners (managed in admin) */}
      {banners.length > 0 && (
        <View style={{ marginBottom: 22 }}>
          <ScrollView
            ref={bannerRef}
            horizontal
            showsHorizontalScrollIndicator={false}
            snapToInterval={BANNER_WIDTH + 12}
            decelerationRate="fast"
            contentContainerStyle={{ paddingHorizontal: 16, gap: 12 }}
            onMomentumScrollEnd={(e) => setBannerIndex(Math.round(e.nativeEvent.contentOffset.x / (BANNER_WIDTH + 12)))}
          >
            {banners.map((b, i) => (
              <Image key={b.id || i} source={{ uri: b.image || b.imageUrl }} style={styles.banner} resizeMode="cover" />
            ))}
          </ScrollView>
          {banners.length > 1 && (
            <View style={styles.dots}>
              {banners.map((_, i) => (
                <View key={i} style={[styles.dot, i === bannerIndex && styles.dotActive]} />
              ))}
            </View>
          )}
        </View>
      )}

      {/* What's on your mind? */}
      <Text style={styles.mindTitle}>{firstName ? `${firstName}, what's on your mind?` : "What's on your mind?"}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.mindRow}>
        {CRAVINGS.map((c) => (
          <TouchableOpacity key={c.label} style={styles.mindItem} onPress={() => openSearch(c.label)} activeOpacity={0.8}>
            <View style={styles.mindCircle}>
              <Ionicons name={c.icon} size={26} color={colors.primary} />
            </View>
            <Text style={styles.mindLabel}>{c.label}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {/* Filters */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
        <TouchableOpacity
          style={[styles.filterChip, openOnly && styles.filterChipOn]}
          onPress={() => { tap(); setOpenOnly(!openOnly); }}
        >
          <Ionicons name="flash" size={13} color={openOnly ? colors.success : colors.textMain} />
          <Text style={[styles.filterText, openOnly && { color: colors.success }]}>Open now</Text>
        </TouchableOpacity>
        {CATEGORIES.map((cat) => {
          const on = activeCategory === cat;
          return (
            <TouchableOpacity key={cat} style={[styles.filterChip, on && styles.filterChipActive]} onPress={() => { tap(); setActiveCategory(cat); }}>
              <Text style={[styles.filterText, on && { color: colors.onPrimary }]}>{cat}</Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      <Text style={styles.listTitle}>
        {loading ? 'Stores near you' : `${openCount} ${openCount === 1 ? 'store' : 'stores'} open now`}
      </Text>
    </View>
  );

  return (
    <View style={styles.container}>
      {/* Location + search */}
      <View style={[styles.top, { paddingTop: insets.top + 10 }]}>
        <View style={styles.locRow}>
          <Ionicons name="location" size={22} color={colors.primary} />
          <View style={{ flex: 1 }}>
            {isEditingAddress ? (
              <TextInput
                style={styles.addressInput}
                value={address}
                onChangeText={setAddress}
                autoFocus
                onBlur={saveAddress}
                onSubmitEditing={saveAddress}
                returnKeyType="done"
              />
            ) : (
              <TouchableOpacity onPress={() => setIsEditingAddress(true)} style={styles.addressBtn} accessibilityLabel="Change delivery address">
                <Text style={styles.address} numberOfLines={1}>{address}</Text>
                <Ionicons name="chevron-down" size={16} color={colors.textMain} />
              </TouchableOpacity>
            )}
            <Text style={styles.college} numberOfLines={1}>{activeCollegeName}</Text>
          </View>
          <TouchableOpacity style={styles.avatar} onPress={() => navigation.navigate('Profile')} accessibilityLabel="Profile">
            <Text style={styles.avatarText}>{(firstName || 'Z').charAt(0).toUpperCase()}</Text>
          </TouchableOpacity>
        </View>
        <TouchableOpacity style={styles.search} activeOpacity={0.9} onPress={() => openSearch()} accessibilityRole="search">
          <Ionicons name="search" size={20} color={colors.primaryDark} />
          <Text style={styles.searchPlaceholder}>Search "cold coffee"</Text>
        </TouchableOpacity>
      </View>

      <FlatList
        data={loading ? [] : visibleStores}
        keyExtractor={(item) => item.id || item._id || item.name}
        renderItem={renderStoreCard}
        ListHeaderComponent={header}
        contentContainerStyle={{ paddingTop: 14, paddingBottom: 120 }}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); fetchData(false); }} tintColor={colors.primary} />
        }
        ListEmptyComponent={
          loading ? (
            <View style={{ paddingHorizontal: 16 }}>
              <StoreCardSkeleton />
              <StoreCardSkeleton />
            </View>
          ) : (
            <EmptyState
              icon="storefront-outline"
              title="No stores match"
              text={openOnly ? 'No store is open right now with these filters.' : 'Try another category.'}
              action="Clear filters"
              onAction={() => { setActiveCategory('All'); setOpenOnly(false); }}
            />
          )
        }
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgColor },
  top: { paddingHorizontal: 16, paddingBottom: 12, gap: 12, backgroundColor: colors.bgColor },
  locRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  addressBtn: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  address: { fontSize: 17, fontWeight: '800', color: colors.textMain, flexShrink: 1 },
  addressInput: { fontSize: 17, fontWeight: '800', color: colors.textMain, padding: 0, borderBottomWidth: 1, borderBottomColor: colors.primary },
  college: { fontSize: 13, color: colors.textMuted, marginTop: 1 },
  avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 16, fontWeight: '800', color: colors.onPrimary },
  search: { height: 48, borderRadius: 14, backgroundColor: '#FFFFFF', flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14 },
  searchPlaceholder: { fontSize: 15, color: '#5B6785', fontWeight: '500' },

  banner: { width: BANNER_WIDTH, height: BANNER_HEIGHT, borderRadius: 20, backgroundColor: colors.cardBg },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 5, marginTop: 10 },
  dot: { width: 5, height: 5, borderRadius: 3, backgroundColor: colors.borderStrong },
  dotActive: { width: 18, backgroundColor: colors.primary },

  mindTitle: { fontSize: 13, fontWeight: '700', color: colors.textMuted, letterSpacing: 1.2, textTransform: 'uppercase', textAlign: 'center', marginBottom: 14, paddingHorizontal: 16 },
  mindRow: { paddingHorizontal: 16, gap: 14, marginBottom: 20 },
  mindItem: { alignItems: 'center', gap: 6, width: 64 },
  mindCircle: { width: 64, height: 64, borderRadius: 32, backgroundColor: colors.raised, alignItems: 'center', justifyContent: 'center' },
  mindLabel: { fontSize: 13, fontWeight: '600', color: colors.textMain },

  filterRow: { paddingHorizontal: 16, gap: 8, marginBottom: 20 },
  filterChip: { height: 36, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.cardBg, flexDirection: 'row', alignItems: 'center', gap: 6 },
  filterChipOn: { borderColor: colors.success, backgroundColor: colors.successGlow },
  filterChipActive: { backgroundColor: '#FFFFFF', borderColor: '#FFFFFF' },
  filterText: { fontSize: 13, fontWeight: '700', color: colors.textMain },

  listTitle: { fontSize: 18, fontWeight: '800', color: colors.textMain, paddingHorizontal: 16, marginBottom: 12 },

  storeCard: { marginHorizontal: 16, marginBottom: 18, borderRadius: 20, backgroundColor: colors.cardBg, overflow: 'hidden' },
  storePhotoWrap: { height: 170 },
  storePhoto: { width: '100%', height: '100%' },
  photoFallback: { backgroundColor: colors.raised, alignItems: 'center', justifyContent: 'center' },
  closedOverlay: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(11,19,43,0.7)', alignItems: 'center', justifyContent: 'center' },
  closedText: { color: '#fff', fontSize: 16, fontWeight: '800' },
  busyTag: { position: 'absolute', left: 0, bottom: 14, flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: colors.offerBlue, paddingLeft: 10, paddingRight: 12, paddingVertical: 6, borderTopRightRadius: 8, borderBottomRightRadius: 8 },
  busyText: { color: '#fff', fontSize: 13, fontWeight: '800' },
  storeInfo: { padding: spacing.md + 2, gap: 4 },
  storeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  storeName: { flex: 1, fontSize: 18, fontWeight: '800', color: colors.textMain },
  storeTags: { fontSize: 14, color: colors.textMuted },
  etaRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 2 },
  etaText: { fontSize: 13, fontWeight: '700', color: colors.primary },
});

export default HomeScreen;
