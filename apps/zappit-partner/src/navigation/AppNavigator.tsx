import React, { useEffect } from 'react';
import { View, ActivityIndicator, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../components/ui/Text';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { useAuthStore, initAuthListener, normalizeRole } from '../store/authStore';
import { colors } from '../theme/colors';

// Screens
import LoginScreen from '../screens/LoginScreen';
import StoreDashboardScreen from '../screens/StoreDashboardScreen';
import DeliveryDashboardScreen from '../screens/DeliveryDashboardScreen';
import AdminDashboardScreen from '../screens/AdminDashboardScreen';

const Stack = createNativeStackNavigator();

const Loader = () => (
  <View style={{ flex: 1, backgroundColor: colors.bgColor, justifyContent: 'center', alignItems: 'center' }}>
    <ActivityIndicator size="large" color={colors.primary} />
  </View>
);

/** Shown when we are signed in but cannot tell which dashboard the account belongs to. */
const NoRoleScreen = ({ failed }: { failed: boolean }) => {
  const { fetchProfile, logout } = useAuthStore();
  return (
    <View style={styles.wrap}>
      <Ionicons name={failed ? 'cloud-offline-outline' : 'person-circle-outline'} size={48} color={colors.primary} />
      <Text style={styles.title}>{failed ? "Couldn't load your account" : 'Not a partner account'}</Text>
      <Text style={styles.body}>
        {failed
          ? 'Check your internet connection and try again.'
          : 'This login is not linked to a store, rider or admin account. Ask the Zappit admin to add you.'}
      </Text>
      <TouchableOpacity style={styles.primary} onPress={() => fetchProfile()}>
        <Text style={styles.primaryText}>Try again</Text>
      </TouchableOpacity>
      <TouchableOpacity style={styles.secondary} onPress={() => logout()}>
        <Text style={styles.secondaryText}>Sign out</Text>
      </TouchableOpacity>
    </View>
  );
};

const AppNavigator = () => {
  const { firebaseUser, profile, isLoading, isInitialized, profileStatus } = useAuthStore();

  useEffect(() => {
    const unsubscribe = initAuthListener();
    return () => unsubscribe();
  }, []);

  if (!isInitialized || isLoading) return <Loader />;

  // Never pick a dashboard until this account's staff role is known:
  // a rider used to land on the store dashboard while the role was loading.
  const role = normalizeRole(profile?.role);
  const waiting = !!firebaseUser && (profileStatus === 'idle' || profileStatus === 'loading');
  if (waiting) return <Loader />;

  return (
    <NavigationContainer>
      <Stack.Navigator screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bgColor } }}>
        {!firebaseUser ? (
          <Stack.Screen name="Login" component={LoginScreen} />
        ) : role === 'admin' ? (
          <Stack.Screen name="AdminDashboard" component={AdminDashboardScreen} />
        ) : role === 'delivery' ? (
          <Stack.Screen name="DeliveryDashboard" component={DeliveryDashboardScreen} />
        ) : role === 'store_owner' ? (
          <Stack.Screen name="StoreDashboard" component={StoreDashboardScreen} />
        ) : (
          <Stack.Screen name="NoRole">{() => <NoRoleScreen failed={profileStatus === 'error'} />}</Stack.Screen>
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
};

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: colors.bgColor, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 10 },
  title: { fontSize: 20, fontWeight: '800', color: colors.textMain, textAlign: 'center', marginTop: 6 },
  body: { fontSize: 14, color: colors.textMuted, textAlign: 'center', lineHeight: 20, marginBottom: 12 },
  primary: { backgroundColor: colors.primary, borderRadius: 14, paddingVertical: 14, alignSelf: 'stretch', alignItems: 'center' },
  primaryText: { color: colors.onPrimary, fontWeight: '800', fontSize: 15 },
  secondary: { paddingVertical: 12, alignSelf: 'stretch', alignItems: 'center' },
  secondaryText: { color: colors.textMuted, fontWeight: '700', fontSize: 14 },
});

export default AppNavigator;
