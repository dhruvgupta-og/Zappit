import React, { useState, useEffect } from 'react';
import { View, TouchableOpacity, StyleSheet, ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView } from 'react-native';
import { Text } from '../components/ui/Text';
import { TextInput } from '../components/ui/TextInput';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { signInWithEmailAndPassword } from 'firebase/auth';
import { auth } from '../config/firebase';
import { useAuthStore } from '../store/authStore';
import { colors } from '../theme/colors';
import { typography, spacing, radius } from '../theme/typography';


const LoginScreen = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const { fetchProfile } = useAuthStore();

  const handleLogin = async () => {
    setError('');
    if (!email.trim() || !password) { setError('Please fill in all fields.'); return; }
    setLoading(true);
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
      await fetchProfile();
    } catch (err: any) {
      setError(err.message?.replace('Firebase: ', '') || 'Login failed.');
    } finally {
      setLoading(false);
    }
  };



  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <View style={styles.logoTile}>
          <Ionicons name="flash" size={40} color={colors.onPrimary} />
        </View>
        <Text style={styles.headline}>Zappit{'\n'}Partner</Text>
        <Text style={styles.subtitle}>For campus stores, delivery riders and admins.</Text>
        <View style={styles.roleRow}>
          {[
            { label: 'Store', icon: 'storefront' as const, c: colors.storeAccent },
            { label: 'Rider', icon: 'bicycle' as const, c: colors.deliveryAccent },
            { label: 'Admin', icon: 'shield-checkmark' as const, c: colors.adminAccent },
          ].map(r => (
            <View key={r.label} style={styles.roleChip}>
              <Ionicons name={r.icon} size={13} color={r.c} />
              <Text style={[styles.roleText, { color: r.c }]}>{r.label}</Text>
            </View>
          ))}
        </View>

        <View style={{ flex: 1, minHeight: 32 }} />

        {error ? (
          <View style={styles.errorBox}>
            <Ionicons name="alert-circle" size={16} color={colors.errorText} />
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : null}

        <Text style={styles.label}>Partner email</Text>
        <View style={styles.inputWrapper}>
          <Ionicons name="mail-outline" size={18} color={colors.textMuted} style={{ marginRight: 10 }} />
          <TextInput style={styles.input} value={email} onChangeText={setEmail} placeholder="you@zappit.shop" autoCapitalize="none" keyboardType="email-address" autoCorrect={false} />
        </View>

        <Text style={[styles.label, { marginTop: 14 }]}>Password</Text>
        <View style={styles.inputWrapper}>
          <Ionicons name="lock-closed-outline" size={18} color={colors.textMuted} style={{ marginRight: 10 }} />
          <TextInput style={styles.input} value={password} onChangeText={setPassword} placeholder="Password" secureTextEntry={!showPass} onSubmitEditing={handleLogin} />
          <TouchableOpacity
            accessibilityLabel={showPass ? 'Hide password' : 'Show password'}
            onPress={() => {
              try { Haptics.selectionAsync(); } catch {}
              setShowPass(!showPass);
            }}
          >
            <Ionicons name={showPass ? 'eye-off-outline' : 'eye-outline'} size={20} color={colors.textMuted} />
          </TouchableOpacity>
        </View>

        <TouchableOpacity
          style={[styles.primaryBtn, loading && { opacity: 0.7 }]}
          onPress={() => {
            try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch {}
            handleLogin();
          }}
          disabled={loading}
          activeOpacity={0.85}
        >
          {loading ? <ActivityIndicator color={colors.onPrimary} /> : <Text style={styles.primaryBtnText}>Sign in</Text>}
        </TouchableOpacity>
        <Text style={styles.hint}>Accounts are created by the Zappit admin. Ask them if you can't sign in.</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgColor },
  scrollContent: { flexGrow: 1, paddingHorizontal: 24, paddingTop: 72, paddingBottom: 32 },
  logoTile: { width: 72, height: 72, borderRadius: 22, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', marginBottom: 28 },
  headline: { fontSize: 40, lineHeight: 44, fontWeight: '800', color: colors.textMain, letterSpacing: -1 },
  subtitle: { fontSize: 16, lineHeight: 22, color: colors.textMuted, marginTop: 10 },
  roleRow: { flexDirection: 'row', gap: 8, marginTop: 16 },
  roleChip: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 6, borderRadius: radius.full, backgroundColor: colors.cardBg, borderWidth: 1, borderColor: colors.borderColor },
  roleText: { fontSize: 12, fontWeight: '700' },
  errorBox: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.errorGlow, borderRadius: radius.md, padding: spacing.md, marginBottom: spacing.md },
  errorText: { flex: 1, color: colors.errorText, fontSize: 13, fontWeight: '500' },
  label: { fontSize: 13, fontWeight: '600', color: colors.textMuted, marginBottom: 6 },
  inputWrapper: { height: 52, flexDirection: 'row', alignItems: 'center', backgroundColor: colors.cardBg, borderRadius: 14, borderWidth: 1, borderColor: colors.borderColor, paddingHorizontal: 14 },
  input: { flex: 1, fontSize: 16, color: colors.textMain },
  primaryBtn: { height: 56, backgroundColor: colors.primary, borderRadius: 16, alignItems: 'center', justifyContent: 'center', marginTop: 20 },
  primaryBtnText: { fontSize: 16, fontWeight: '800', color: colors.onPrimary },
  hint: { fontSize: 12, color: colors.textSubtle, textAlign: 'center', marginTop: 14, lineHeight: 18 },
});

export default LoginScreen;
