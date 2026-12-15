import React, { useEffect, useRef, useState } from 'react';
import { View, TouchableOpacity, StyleSheet, FlatList, Image, ActivityIndicator, Keyboard } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Text } from '../components/ui/Text';
import { TextInput } from '../components/ui/TextInput';
import { VegMark, EmptyState } from '../components/ui/kit';
import { storesApi, SearchDish, SearchResult } from '../api/stores';
import { useAuthStore } from '../store/authStore';
import { colors } from '../theme/colors';

const RECENT_KEY = 'recentSearches';
const MAX_RECENT = 8;

// Highlights the part of a dish name that matches the search text
function Highlight({ text, query }: { text: string; query: string }) {
  const i = text.toLowerCase().indexOf(query.toLowerCase());
  if (!query || i < 0) return <Text style={styles.dishName}>{text}</Text>;
  return (
    <Text style={styles.dishName}>
      {text.slice(0, i)}
      <Text style={[styles.dishName, { color: colors.primary }]}>{text.slice(i, i + query.length)}</Text>
      {text.slice(i + query.length)}
    </Text>
  );
}

const SearchScreen = ({ navigation, route }: any) => {
  const insets = useSafeAreaInsets();
  const { profile } = useAuthStore();
  const [query, setQuery] = useState<string>(route?.params?.query || '');
  const [result, setResult] = useState<SearchResult>({ dishes: [], stores: [], trending: [] });
  const [loading, setLoading] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  const reqId = useRef(0);

  useEffect(() => {
    AsyncStorage.getItem(RECENT_KEY).then((v) => {
      try { if (v) setRecent(JSON.parse(v)); } catch {}
    });
  }, []);

  // Live results: wait 250 ms after typing stops; ignore answers to older requests
  useEffect(() => {
    const q = query.trim();
    const id = ++reqId.current;
    setLoading(q.length >= 2);
    const t = setTimeout(async () => {
      try {
        const r = await storesApi.search(q, profile?.college_id);
        if (id === reqId.current) setResult(r);
      } catch {
        // keep the previous results on a network error
      } finally {
        if (id === reqId.current) setLoading(false);
      }
    }, q.length >= 2 ? 250 : 0);
    return () => clearTimeout(t);
  }, [query, profile?.college_id]);

  const remember = (q: string) => {
    const clean = q.trim();
    if (clean.length < 2) return;
    const next = [clean, ...recent.filter((r) => r.toLowerCase() !== clean.toLowerCase())].slice(0, MAX_RECENT);
    setRecent(next);
    AsyncStorage.setItem(RECENT_KEY, JSON.stringify(next));
  };

  const clearRecent = () => {
    setRecent([]);
    AsyncStorage.removeItem(RECENT_KEY);
  };

  const openDish = (d: SearchDish) => {
    remember(query);
    Keyboard.dismiss();
    navigation.navigate('StoreDetail', { storeId: d.store_id, focusItemId: d.id });
  };

  const q = query.trim();
  const showResults = q.length >= 2;

  const renderDish = ({ item: d }: { item: SearchDish }) => {
    const unavailable = !d.store_open || !d.is_available;
    return (
      <TouchableOpacity style={[styles.dishRow, unavailable && { opacity: 0.5 }]} onPress={() => openDish(d)} activeOpacity={0.8}>
        {d.image ? (
          <Image source={{ uri: d.image }} style={styles.dishImg} />
        ) : (
          <View style={[styles.dishImg, styles.dishImgFallback]}>
            <Ionicons name="restaurant" size={20} color={colors.primary} />
          </View>
        )}
        <View style={{ flex: 1, gap: 3 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <VegMark veg={d.isVeg} size={12} />
            <Highlight text={d.name} query={q} />
          </View>
          <Text style={styles.dishMeta} numberOfLines={1}>
            {d.store_name}
            {unavailable ? (d.store_open ? ' · Sold out' : ' · Closed') : d.delivery_time_mins ? ` · ${d.delivery_time_mins} min` : ''}
          </Text>
        </View>
        <Text style={styles.dishPrice}>₹{d.price}</Text>
      </TouchableOpacity>
    );
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top + 8 }]}>
      <View style={styles.bar}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.back} accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={22} color={colors.textMain} />
        </TouchableOpacity>
        <View style={styles.inputWrap}>
          <Ionicons name="search" size={18} color={colors.primaryDark} />
          <TextInput
            style={styles.input}
            value={query}
            onChangeText={setQuery}
            placeholder="Search dishes or stores"
            placeholderTextColor="#7C88A6"
            autoFocus
            returnKeyType="search"
            onSubmitEditing={() => remember(query)}
          />
          {loading ? (
            <ActivityIndicator size="small" color={colors.primaryDark} />
          ) : query.length > 0 ? (
            <TouchableOpacity onPress={() => setQuery('')} hitSlop={10} accessibilityLabel="Clear search">
              <Ionicons name="close-circle" size={18} color="#7C88A6" />
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      {showResults ? (
        <FlatList
          data={result.dishes}
          keyExtractor={(d) => d.id}
          renderItem={renderDish}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40 }}
          ListHeaderComponent={
            result.stores.length > 0 ? (
              <View style={{ marginBottom: 8 }}>
                <Text style={styles.groupLabel}>Stores</Text>
                {result.stores.map((s) => (
                  <TouchableOpacity
                    key={s.id}
                    style={styles.storeRow}
                    onPress={() => { remember(query); navigation.navigate('StoreDetail', { storeId: s.id }); }}
                  >
                    <View style={styles.storeIcon}><Ionicons name="storefront" size={18} color={colors.primary} /></View>
                    <Text style={styles.storeName}>{s.name}</Text>
                    <Text style={[styles.dishMeta, { color: s.is_open ? colors.success : colors.errorText }]}>{s.is_open ? 'Open' : 'Closed'}</Text>
                  </TouchableOpacity>
                ))}
                {result.dishes.length > 0 && <Text style={[styles.groupLabel, { marginTop: 16 }]}>Dishes</Text>}
              </View>
            ) : null
          }
          ListEmptyComponent={
            loading ? null : (
              <EmptyState icon="search-outline" title={`No dishes found for "${q}"`} text="Check the spelling, or try a shorter word like “maggi” or “coffee”." />
            )
          }
        />
      ) : (
        <FlatList
          data={[]}
          renderItem={null}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: 16 }}
          ListHeaderComponent={
            <View style={{ gap: 24, paddingTop: 8 }}>
              {recent.length > 0 && (
                <View>
                  <View style={styles.groupHead}>
                    <Text style={styles.groupLabel}>Recent searches</Text>
                    <TouchableOpacity onPress={clearRecent} hitSlop={10}><Text style={styles.clear}>Clear</Text></TouchableOpacity>
                  </View>
                  <View style={styles.chips}>
                    {recent.map((r) => (
                      <TouchableOpacity key={r} style={styles.chip} onPress={() => setQuery(r)}>
                        <Ionicons name="time-outline" size={14} color={colors.textMuted} />
                        <Text style={styles.chipText}>{r}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              )}
              {result.trending.length > 0 && (
                <View>
                  <Text style={styles.groupLabel}>Trending on your campus</Text>
                  {result.trending.map((t) => (
                    <TouchableOpacity key={t} style={styles.trendRow} onPress={() => setQuery(t)}>
                      <Ionicons name="trending-up" size={18} color={colors.primaryDark} />
                      <Text style={styles.trendText}>{t}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}
            </View>
          }
        />
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgColor },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingBottom: 12 },
  back: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.cardBg, alignItems: 'center', justifyContent: 'center' },
  inputWrap: { flex: 1, height: 46, borderRadius: 14, backgroundColor: '#FFFFFF', flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12 },
  input: { flex: 1, fontSize: 16, color: colors.onPrimary, fontWeight: '600', paddingVertical: 0 },
  groupHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  groupLabel: { fontSize: 12, fontWeight: '700', color: colors.textMuted, letterSpacing: 0.8, textTransform: 'uppercase', marginBottom: 10 },
  clear: { fontSize: 13, fontWeight: '700', color: colors.primary },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { height: 36, paddingHorizontal: 12, borderRadius: 18, borderWidth: 1, borderColor: colors.borderStrong, flexDirection: 'row', alignItems: 'center', gap: 6 },
  chipText: { fontSize: 14, color: colors.textMain },
  trendRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  trendText: { fontSize: 15, color: colors.textMain },
  dishRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.divider },
  dishImg: { width: 52, height: 52, borderRadius: 12 },
  dishImgFallback: { backgroundColor: colors.raised, alignItems: 'center', justifyContent: 'center' },
  dishName: { fontSize: 16, fontWeight: '700', color: colors.textMain, flexShrink: 1 },
  dishMeta: { fontSize: 13, color: colors.textMuted },
  dishPrice: { fontSize: 15, fontWeight: '700', color: colors.textMain },
  storeRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  storeIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: colors.raised, alignItems: 'center', justifyContent: 'center' },
  storeName: { flex: 1, fontSize: 15, fontWeight: '700', color: colors.textMain },
});

export default SearchScreen;
