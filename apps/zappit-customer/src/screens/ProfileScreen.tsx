import React, { useState, useEffect } from 'react';
import { View, StyleSheet, TouchableOpacity, ScrollView, Alert, ActivityIndicator, Linking } from 'react-native';
import { Text } from '../components/ui/Text';
import { TextInput } from '../components/ui/TextInput';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useAuthStore } from '../store/authStore';
import { useCartStore } from '../store/cartStore';
import { usersApi } from '../api/users';
import { storesApi } from '../api/stores';
import { College } from '../types';
import { colors } from '../theme/colors';
import { typography, spacing, radius } from '../theme/typography';
import { showToast } from '../store/toastStore';
import { checkAndApplyUpdate, getUpdateInfo } from '../utils/updateManager';

const ProfileScreen = () => {
  const { profile, setProfile, logout, firebaseUser } = useAuthStore();
  const clearCart = useCartStore((state) => state.clearCart);

  const [isEditing, setIsEditing] = useState(false);
  const [name, setName] = useState(profile?.name || '');
  const [phone, setPhone] = useState(profile?.phone || '');
  const [college, setCollege] = useState(profile?.college_name || profile?.college || '');
  const [collegeId, setCollegeId] = useState(profile?.college_id || '');
  const [colleges, setColleges] = useState<College[]>([]);
  const [loading, setLoading] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  const updateInfo = getUpdateInfo();

  useEffect(() => {
    storesApi.getColleges().then(setColleges).catch(() => {});
  }, []);

  const handleCheckUpdates = async () => {
    setCheckingUpdate(true);
    try {
      await checkAndApplyUpdate(true);
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleWhatsAppSupport = () => {
    const text = encodeURIComponent(
      `Hi Zappit Support, I need help with my account (${profile?.name || 'Customer'}, Phone: ${profile?.phone || 'N/A'}, College: ${profile?.college_name || 'N/A'}).`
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

  const handleLogout = () => {
    Alert.alert('Sign Out', 'Are you sure you want to sign out?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign Out', style: 'destructive', onPress: logout },
    ]);
  };

  const handleSave = async () => {
    if (!firebaseUser?.uid || !firebaseUser?.email || !profile) return;
    setLoading(true);
    try {
      const selectedCollege = colleges.find((c) => (c.id || c._id) === collegeId);
      const collegeName = selectedCollege?.name || college;
      const collegeChanged = collegeId !== profile.college_id;
      await usersApi.updateProfile(firebaseUser.uid, { ...profile, uid: firebaseUser.uid, email: firebaseUser.email, name, phone, college_name: collegeName, college_id: collegeId });
      setProfile({ ...profile, name, phone, college_name: collegeName, college_id: collegeId });
      if (collegeChanged) {
        clearCart();
      }
      setIsEditing(false);
      showToast(collegeChanged ? 'Profile updated! Cart reset for new college.' : 'Profile updated successfully!', 'success');
    } catch (err: any) {
      showToast(err.message || 'Could not update profile', 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <View style={styles.header}>
        <Text style={styles.title}>Profile</Text>
        {isEditing ? (
          <TouchableOpacity onPress={handleSave} disabled={loading} style={styles.editBtn}>
            {loading ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.editBtnText}>Save</Text>}
          </TouchableOpacity>
        ) : (
          <TouchableOpacity onPress={() => setIsEditing(true)} style={styles.editBtnLight}>
            <Text style={styles.editBtnTextLight}>Edit</Text>
          </TouchableOpacity>
        )}
      </View>

      <ScrollView contentContainerStyle={{ padding: spacing.xl }}>
        <View style={styles.avatarContainer}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{profile?.name?.charAt(0) || 'U'}</Text>
          </View>
          {isEditing ? (
            <TextInput style={styles.editInputName} value={name} onChangeText={setName} placeholder="Your Name" placeholderTextColor={colors.textMuted} />
          ) : (
            <Text style={styles.name}>{profile?.name || 'User'}</Text>
          )}
          <Text style={styles.email}>{profile?.email}</Text>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Account Details</Text>
          <View style={styles.card}>
            <View style={styles.row}>
              <Text style={styles.label}>Phone</Text>
              {isEditing ? (
                <TextInput style={styles.editInput} value={phone} onChangeText={setPhone} placeholder="Phone Number" keyboardType="phone-pad" placeholderTextColor={colors.textMuted} />
              ) : (
                <Text style={styles.value}>{profile?.phone || 'Not set'}</Text>
              )}
            </View>
            <View style={styles.divider} />
            <View style={styles.row}>
              <Text style={styles.label}>College</Text>
              {!isEditing && (
                <Text style={styles.value}>{profile?.college_name || profile?.college || 'Not set'}</Text>
              )}
            </View>
            {isEditing && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.lg }}>
                {colleges.map((c) => {
                  const cId = c.id || c._id;
                  const isActive = collegeId === cId || (college === c.name && !collegeId);
                  return (
                    <TouchableOpacity
                      key={cId}
                      style={[styles.collegeChip, isActive && styles.collegeChipActive]}
                      onPress={() => { setCollegeId(cId!); setCollege(c.name); }}
                    >
                      <Text style={[styles.collegeChipText, isActive && styles.collegeChipTextActive]}>
                        🎓 {c.name}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            )}
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Preferences</Text>
          <View style={styles.card}>
            <TouchableOpacity style={styles.rowBtn}>
              <Text style={styles.btnLabel}>Push Notifications</Text>
              <Text style={styles.btnValue}>Enabled</Text>
            </TouchableOpacity>
            <View style={styles.divider} />
            <TouchableOpacity
              style={styles.rowBtn}
              onPress={() => {
                try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch {}
                showToast('Saved addresses will be available in the next release.', 'info');
              }}
            >
              <Text style={styles.btnLabel}>Saved Addresses</Text>
              <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
            </TouchableOpacity>
            <View style={styles.divider} />
            <TouchableOpacity
              style={styles.rowBtn}
              onPress={() => {
                try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch {}
                handleWhatsAppSupport();
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Ionicons name="logo-whatsapp" size={18} color="#25D366" />
                <Text style={styles.btnLabel}>Help & WhatsApp Support</Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 13 }}>Chat Now</Text>
                <Ionicons name="arrow-forward" size={13} color={colors.primary} />
              </View>
            </TouchableOpacity>
            <View style={styles.divider} />
            <TouchableOpacity style={styles.rowBtn} onPress={handleCheckUpdates} disabled={checkingUpdate}>
              <View style={{ flex: 1, marginRight: spacing.md }}>
                <Text style={styles.btnLabel}>Check for Updates</Text>
                <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 2 }}>
                  v1.0.1 • Channel: {updateInfo.channel} • {updateInfo.isEmbeddedLaunch ? 'Base Build' : 'OTA Update'}
                </Text>
              </View>
              {checkingUpdate ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Text style={styles.btnValue}>Check</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Legal & Policies</Text>
          <View style={styles.card}>
            <TouchableOpacity style={styles.rowBtn} onPress={() => Linking.openURL('https://zappit.shop/terms')}>
              <Text style={styles.btnLabel}>Terms & Conditions</Text>
              <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
            </TouchableOpacity>
            <View style={styles.divider} />
            <TouchableOpacity style={styles.rowBtn} onPress={() => Linking.openURL('https://zappit.shop/privacy')}>
              <Text style={styles.btnLabel}>Privacy Policy</Text>
              <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
            </TouchableOpacity>
            <View style={styles.divider} />
            <TouchableOpacity style={styles.rowBtn} onPress={() => Linking.openURL('https://zappit.shop/refunds')}>
              <Text style={styles.btnLabel}>Refund & Cancellation Policy</Text>
              <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
            </TouchableOpacity>
            <View style={styles.divider} />
            <TouchableOpacity style={styles.rowBtn} onPress={() => Linking.openURL('mailto:support@zappit.shop?subject=Zappit%20Student%20Support')}>
              <Text style={styles.btnLabel}>Contact Grievance Officer</Text>
              <Text style={{ color: colors.textMuted }}>support@zappit.shop →</Text>
            </TouchableOpacity>
          </View>
        </View>

        <TouchableOpacity style={styles.logoutBtn} onPress={handleLogout}>
          <Text style={styles.logoutText}>Sign Out</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgColor },
  header: { padding: spacing.xl, paddingBottom: spacing.sm, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { ...typography.h2, color: colors.textMain },
  editBtn: { backgroundColor: colors.primaryDark, paddingHorizontal: 16, paddingVertical: 8, borderRadius: 20 },
  editBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  editBtnLight: { backgroundColor: 'rgba(255,255,255,0.1)', paddingHorizontal: 16, paddingVertical: 8, borderRadius: 20 },
  editBtnTextLight: { color: colors.textMain, fontWeight: '700', fontSize: 14 },

  avatarContainer: { alignItems: 'center', marginBottom: spacing.xxxl, marginTop: spacing.lg },
  avatar: {
    width: 80, height: 80, borderRadius: 40, backgroundColor: colors.primaryDark,
    alignItems: 'center', justifyContent: 'center', marginBottom: spacing.md,
  },
  avatarText: { fontSize: 36, fontWeight: '800', color: '#fff' },
  name: { ...typography.h2, color: colors.textMain, marginBottom: 4 },
  editInputName: { ...typography.h2, color: colors.textMain, marginBottom: 4, borderBottomWidth: 1, borderBottomColor: colors.primary, textAlign: 'center', minWidth: 200 },
  email: { fontSize: 15, color: colors.textMuted },

  section: { marginBottom: spacing.xxl },
  sectionTitle: { fontSize: 13, fontWeight: '700', color: colors.textMuted, textTransform: 'uppercase', marginBottom: spacing.sm, paddingLeft: 4 },
  card: {
    backgroundColor: colors.cardBg, borderRadius: radius.md,
    borderWidth: 1, borderColor: colors.borderColor,
  },
  row: { flexDirection: 'row', justifyContent: 'space-between', padding: spacing.lg },
  rowBtn: { flexDirection: 'row', justifyContent: 'space-between', padding: spacing.lg, alignItems: 'center' },
  label: { fontSize: 15, color: colors.textMuted },
  value: { fontSize: 15, color: colors.textMain, fontWeight: '500' },
  editInput: { fontSize: 15, color: colors.textMain, fontWeight: '500', borderBottomWidth: 1, borderBottomColor: colors.primary, minWidth: 120, textAlign: 'right', padding: 0 },
  btnLabel: { fontSize: 15, color: colors.textMain },
  btnValue: { fontSize: 14, color: colors.primary, fontWeight: '600' },
  divider: { height: 1, backgroundColor: colors.borderColor },

  collegeChip: {
    paddingHorizontal: 16, paddingVertical: 10, borderRadius: radius.full,
    backgroundColor: colors.bgColor, borderWidth: 1, borderColor: colors.borderColor,
    marginRight: spacing.sm,
  },
  collegeChipActive: { backgroundColor: 'rgba(255,193,7,0.15)', borderColor: colors.primary },
  collegeChipText: { fontSize: 13, fontWeight: '600', color: colors.textMuted },
  collegeChipTextActive: { color: colors.primary },

  logoutBtn: {
    backgroundColor: 'rgba(239, 68, 68, 0.1)', borderRadius: radius.md,
    padding: 16, alignItems: 'center', borderWidth: 1, borderColor: 'rgba(239, 68, 68, 0.3)',
    marginTop: spacing.xl,
  },
  logoutText: { color: colors.error, fontWeight: '700', fontSize: 16 },
});

export default ProfileScreen;

