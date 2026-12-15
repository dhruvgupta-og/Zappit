import React, { useState } from 'react';
import { View, TouchableOpacity, StyleSheet, ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, Linking } from 'react-native';
import { Text } from '../components/ui/Text';
import { TextInput } from '../components/ui/TextInput';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  signInWithCredential,
  signInWithPopup,
} from 'firebase/auth';
import { GoogleSignin, statusCodes } from '@react-native-google-signin/google-signin';
import * as WebBrowser from 'expo-web-browser';
import { auth } from '../config/firebase';
import { useAuthStore } from '../store/authStore';
import { usersApi } from '../api/users';
import { colors } from '../theme/colors';
import { typography, spacing, radius } from '../theme/typography';

WebBrowser.maybeCompleteAuthSession();

const GOOGLE_WEB_CLIENT_ID = '12406084456-4rkekvj6h93rm4r90v7c3q324paok1k6.apps.googleusercontent.com';
const GOOGLE_ANDROID_CLIENT_ID = '12406084456-nkg0fjcb4v35il9917lk450dat2m3qla.apps.googleusercontent.com';

// Configure native Google Sign-In once
GoogleSignin.configure({
  webClientId: GOOGLE_WEB_CLIENT_ID,
  // @ts-ignore — androidClientId is valid at runtime but missing from older type defs
  androidClientId: GOOGLE_ANDROID_CLIENT_ID,
  offlineAccess: false,
});

const LoginScreen = ({ navigation }: any) => {
  const [tab, setTab] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [showConfirmPass, setShowConfirmPass] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [showEmail, setShowEmail] = useState(false);



  const friendlyError = (err: any) => {
    const code = err.code || '';
    if (code.includes('user-not-found') || code.includes('wrong-password') || code.includes('invalid-credential'))
      return 'Incorrect email or password. Please try again.';
    if (code.includes('email-already-in-use'))
      return 'An account with this email already exists. Try signing in.';
    if (code.includes('weak-password'))
      return 'Password is too weak. Use at least 6 characters.';
    if (code.includes('invalid-email'))
      return 'Please enter a valid email address.';
    return err.message?.replace('Firebase: ', '') || 'Something went wrong.';
  };

  const handleEmailLogin = async () => {
    setError('');
    if (!email.trim() || !password) { setError('Please fill in all fields.'); return; }
    setLoading(true);
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch (err: any) {
      setError(friendlyError(err));
      setLoading(false);
    }
  };

  const handleEmailRegister = async () => {
    setError('');
    if (!email.trim() || !password || !confirmPassword) { setError('Please fill in all fields.'); return; }
    if (password.length < 6) { setError('Password must be at least 6 characters.'); return; }
    if (password !== confirmPassword) { setError('Passwords do not match.'); return; }
    setLoading(true);
    try {
      const result = await createUserWithEmailAndPassword(auth, email.trim(), password);
      try {
        await usersApi.updateProfile(result.user.uid, {
          email: email.trim(),
          profile_complete: false,
          auth_method: 'email',
        });
      } catch { }
    } catch (err: any) {
      if (err.code === 'auth/email-already-in-use') {
        try {
          await signInWithEmailAndPassword(auth, email.trim(), password);
        } catch {
          setError('An account with this email already exists. Please sign in with your password.');
          setTab('login');
          setLoading(false);
        }
      } else {
        setError(friendlyError(err));
        setLoading(false);
      }
    }
  };

  const handleGoogleLogin = async () => {
    setError('');
    setLoading(true);
    try {
      if (Platform.OS === 'web') {
        // Web: use Firebase popup flow
        const provider = new GoogleAuthProvider();
        await signInWithPopup(auth, provider);
      } else {
        // Native Android/iOS: use native Google Sign-In SDK
        await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
        const userInfo = await GoogleSignin.signIn();
        const idToken = userInfo.data?.idToken;
        if (!idToken) throw new Error('No ID token received from Google.');
        const credential = GoogleAuthProvider.credential(idToken);
        await signInWithCredential(auth, credential);
      }
    } catch (err: any) {
      console.error('Google Sign-In error:', err);
      if (err.code === statusCodes.SIGN_IN_CANCELLED) {
        // User cancelled — no error message needed
      } else if (err.code === statusCodes.IN_PROGRESS) {
        setError('Sign-in already in progress. Please wait.');
      } else if (err.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) {
        setError('Google Play Services is not available on this device.');
      } else if (err.code !== 'auth/popup-closed-by-user') {
        setError(friendlyError(err));
      }
      setLoading(false);
    }
  };

  const submitEmail = () => {
    try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch {}
    tab === 'login' ? handleEmailLogin() : handleEmailRegister();
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* Hero */}
        <View style={styles.logoTile}>
          <Ionicons name="flash" size={40} color={colors.onPrimary} />
        </View>
        <Text style={styles.headline}>Food. Fast.{'\n'}On campus.</Text>
        <Text style={styles.subtitle}>
          Order from your campus canteens and get it at your hostel in 10–15 minutes.
        </Text>

        <View style={{ flex: 1, minHeight: 32 }} />

        {/* Error */}
        {error ? (
          <View style={styles.errorBox}>
            <Ionicons name="alert-circle" size={16} color={colors.errorText} />
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : null}

        {/* Google (primary) */}
        <TouchableOpacity
          style={[styles.googleBtn, loading && { opacity: 0.7 }]}
          onPress={() => {
            try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch {}
            handleGoogleLogin();
          }}
          disabled={loading}
          activeOpacity={0.85}
        >
          {loading && !showEmail ? (
            <ActivityIndicator color={colors.onPrimary} size="small" />
          ) : (
            <>
              <Ionicons name="logo-google" size={20} color="#4285F4" />
              <Text style={styles.googleBtnText}>Continue with Google</Text>
            </>
          )}
        </TouchableOpacity>

        {/* Email (secondary, expands) */}
        {!showEmail ? (
          <TouchableOpacity
            style={styles.emailToggle}
            onPress={() => { setShowEmail(true); setError(''); }}
            activeOpacity={0.8}
          >
            <Ionicons name="mail-outline" size={18} color={colors.textMain} />
            <Text style={styles.emailToggleText}>Continue with email</Text>
          </TouchableOpacity>
        ) : (
          <View style={styles.emailCard}>
            <View style={styles.tabContainer}>
              {(['login', 'register'] as const).map((key) => (
                <TouchableOpacity
                  key={key}
                  style={[styles.tab, tab === key && styles.tabActive]}
                  onPress={() => { setTab(key); setError(''); }}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.tabText, tab === key && styles.tabTextActive]}>
                    {key === 'login' ? 'Sign in' : 'Create account'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <View style={styles.inputWrapper}>
              <Ionicons name="mail-outline" size={18} color={colors.textMuted} style={{ marginRight: 10 }} />
              <TextInput
                style={styles.input}
                value={email}
                onChangeText={setEmail}
                placeholder="Email address"
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
              />
            </View>

            <View style={styles.inputWrapper}>
              <Ionicons name="lock-closed-outline" size={18} color={colors.textMuted} style={{ marginRight: 10 }} />
              <TextInput
                style={styles.input}
                value={password}
                onChangeText={setPassword}
                placeholder="Password"
                secureTextEntry={!showPass}
                onSubmitEditing={tab === 'login' ? submitEmail : undefined}
              />
              <TouchableOpacity onPress={() => setShowPass(!showPass)} style={styles.eyeBtn} accessibilityLabel={showPass ? 'Hide password' : 'Show password'}>
                <Ionicons name={showPass ? 'eye-off-outline' : 'eye-outline'} size={20} color={colors.textMuted} />
              </TouchableOpacity>
            </View>

            {tab === 'register' && (
              <View style={styles.inputWrapper}>
                <Ionicons name="lock-closed-outline" size={18} color={colors.textMuted} style={{ marginRight: 10 }} />
                <TextInput
                  style={styles.input}
                  value={confirmPassword}
                  onChangeText={setConfirmPassword}
                  placeholder="Confirm password"
                  secureTextEntry={!showConfirmPass}
                  onSubmitEditing={submitEmail}
                />
                <TouchableOpacity onPress={() => setShowConfirmPass(!showConfirmPass)} style={styles.eyeBtn} accessibilityLabel={showConfirmPass ? 'Hide password' : 'Show password'}>
                  <Ionicons name={showConfirmPass ? 'eye-off-outline' : 'eye-outline'} size={20} color={colors.textMuted} />
                </TouchableOpacity>
              </View>
            )}

            <TouchableOpacity
              style={[styles.primaryBtn, loading && { opacity: 0.7 }]}
              onPress={submitEmail}
              disabled={loading}
              activeOpacity={0.85}
            >
              {loading ? (
                <ActivityIndicator color={colors.onPrimary} size="small" />
              ) : (
                <Text style={styles.primaryBtnText}>{tab === 'login' ? 'Sign in' : 'Create account'}</Text>
              )}
            </TouchableOpacity>
          </View>
        )}

        <Text style={styles.terms}>
          By continuing you agree to our{' '}
          <Text style={styles.termsLink} onPress={() => WebBrowser.openBrowserAsync('https://zappit.shop/terms')}>Terms</Text>
          {' '}and{' '}
          <Text style={styles.termsLink} onPress={() => WebBrowser.openBrowserAsync('https://zappit.shop/privacy')}>Privacy policy</Text>.
        </Text>
        <View style={styles.legalLinksRow}>
          <TouchableOpacity onPress={() => WebBrowser.openBrowserAsync('https://zappit.shop')}>
            <Text style={styles.legalLinkText}>zappit.shop</Text>
          </TouchableOpacity>
          <Text style={styles.legalDot}>·</Text>
          <TouchableOpacity onPress={() => Linking.openURL('mailto:zappt.shop@gmail.com')}>
            <Text style={styles.legalLinkText}>Support</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgColor },
  scrollContent: { flexGrow: 1, paddingHorizontal: 24, paddingTop: 72, paddingBottom: 32 },

  logoTile: {
    width: 72, height: 72, borderRadius: 22, backgroundColor: colors.primary,
    alignItems: 'center', justifyContent: 'center', marginBottom: 28,
  },
  headline: { fontSize: 40, lineHeight: 44, fontWeight: '800', color: colors.textMain, letterSpacing: -1 },
  subtitle: { fontSize: 16, lineHeight: 22, color: colors.textMuted, marginTop: 10 },

  errorBox: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: colors.errorGlow, borderRadius: radius.md, padding: spacing.md, marginBottom: spacing.md,
  },
  errorText: { flex: 1, color: colors.errorText, fontSize: 13, fontWeight: '500' },

  googleBtn: {
    height: 56, borderRadius: 16, backgroundColor: '#FFFFFF',
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10,
  },
  googleBtnText: { color: colors.onPrimary, fontSize: 16, fontWeight: '700' },
  emailToggle: {
    height: 52, borderRadius: 16, marginTop: 12, borderWidth: 1, borderColor: colors.borderStrong,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
  },
  emailToggleText: { color: colors.textMain, fontSize: 15, fontWeight: '600' },

  emailCard: {
    marginTop: 12, backgroundColor: colors.cardBg, borderRadius: radius.lg,
    borderWidth: 1, borderColor: colors.borderColor, padding: spacing.lg, gap: 12,
  },
  tabContainer: { flexDirection: 'row', backgroundColor: colors.raised, borderRadius: radius.md, padding: 4 },
  tab: { flex: 1, paddingVertical: 9, alignItems: 'center', borderRadius: 9 },
  tabActive: { backgroundColor: colors.bgColor },
  tabText: { fontSize: 14, fontWeight: '600', color: colors.textSubtle },
  tabTextActive: { color: colors.textMain },
  inputWrapper: {
    height: 52, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14,
    backgroundColor: colors.raised, borderRadius: 14, borderWidth: 1, borderColor: colors.borderColor,
  },
  input: { flex: 1, color: colors.textMain, fontSize: 15 },
  eyeBtn: { padding: 6 },
  primaryBtn: {
    height: 52, borderRadius: 14, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center',
  },
  primaryBtnText: { color: colors.onPrimary, fontSize: 16, fontWeight: '800' },

  terms: { fontSize: 12, lineHeight: 18, color: colors.textSubtle, textAlign: 'center', marginTop: 20 },
  termsLink: { color: colors.primary },
  legalLinksRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8, marginTop: 10 },
  legalLinkText: { fontSize: 12, color: colors.textMuted, fontWeight: '600' },
  legalDot: { color: colors.textSubtle },
});

export default LoginScreen;
