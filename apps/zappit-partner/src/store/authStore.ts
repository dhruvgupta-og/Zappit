import { create } from 'zustand';
import { User as FirebaseUser, onAuthStateChanged } from 'firebase/auth';
import { auth } from '../config/firebase';
import { apiClient } from '../api/client';
import { usersApi } from '../api/users';
import { registerForPushNotificationsAsync } from '../utils/notifications';
import { User } from '../types';

export type PartnerRole = 'admin' | 'delivery' | 'store_owner';
export type ProfileStatus = 'idle' | 'loading' | 'ready' | 'error';

/** Maps every spelling of a staff role we have seen to the three dashboards. */
export const normalizeRole = (raw?: string | null): PartnerRole | null => {
  const r = String(raw || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (r === 'admin' || r === 'super_admin') return 'admin';
  if (['delivery', 'rider', 'delivery_boy', 'deliveryboy', 'delivery_partner', 'driver'].includes(r)) return 'delivery';
  if (['store_owner', 'store', 'owner', 'vendor', 'shop', 'storeowner'].includes(r)) return 'store_owner';
  return null;
};

let fetchSeq = 0;

interface AuthState {
  firebaseUser: FirebaseUser | null;
  profile: User | null;
  isLoading: boolean;
  isInitialized: boolean;
  /** 'ready' only once the staff role has been read for the signed-in account. */
  profileStatus: ProfileStatus;

  setFirebaseUser: (user: FirebaseUser | null) => void;
  setProfile: (profile: User | null) => void;
  setLoading: (loading: boolean) => void;
  logout: () => Promise<void>;
  fetchProfile: () => Promise<User | null>;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  firebaseUser: null,
  profile: null,
  isLoading: true,
  isInitialized: false,
  profileStatus: 'idle',

  setFirebaseUser: (user) => set({ firebaseUser: user }),
  setProfile: (profile) => set({ profile }),
  setLoading: (loading) => set({ isLoading: loading }),

  logout: async () => {
    await auth.signOut();
    fetchSeq++;
    set({ firebaseUser: null, profile: null, profileStatus: 'idle' });
  },

  fetchProfile: async () => {
    const user = auth.currentUser;
    console.log('[AuthStore] fetchProfile called, uid:', user?.uid ?? 'NO USER');
    const seq = ++fetchSeq;
    if (!user) {
      set({ profile: null, profileStatus: 'idle' });
      return null;
    }
    // Drop any profile from an earlier account so its dashboard never flashes.
    set((st) => ({ profileStatus: 'loading', profile: st.profile?.uid === user.uid ? st.profile : null }));
    const apply = (profile: User | null, profileStatus: ProfileStatus) => {
      if (seq === fetchSeq && auth.currentUser?.uid === user.uid) set({ profile, profileStatus });
      return profile;
    };
    try {
      // First try to fetch standard profile
      let profileData = null;
      try {
        const res = await apiClient.get(`/api/users/${user.uid}`);
        profileData = res.data.user;
        console.log('[AuthStore] user profile fetched:', JSON.stringify(profileData));
      } catch (e: any) {
        console.warn('[AuthStore] user profile fetch failed:', e?.message);
      }

      // Partner app: always try to merge staff details
      let staffOk = false;
      try {
        const staffRes = await apiClient.get(`/api/users/me/staff`);
        console.log('[AuthStore] staff raw response:', JSON.stringify(staffRes.data));
        if (staffRes.data && staffRes.data.success) {
          const staffData = staffRes.data;
          profileData = {
            ...(profileData || {}),
            uid: user.uid,
            email: user.email,
            role: normalizeRole(staffData.role) || staffData.role,
            name: staffData.name || profileData?.name || '',
            college_id: staffData.college_id,
            college_name: staffData.college_name,
            store_name: staffData.store_name,
            store_id: staffData.store_id,
          };
          staffOk = true;
          console.log('[AuthStore] merged profile:', JSON.stringify(profileData));
        } else {
          console.warn('[AuthStore] staff response not success:', JSON.stringify(staffRes.data));
        }
      } catch (e: any) {
        console.error('[AuthStore] staff fetch error:', e?.message, e?.response?.data);
      }

      if (!staffOk) {
        // Without the staff record we cannot know which dashboard to open.
        console.warn('[AuthStore] staff role unavailable');
        return apply(profileData, 'error');
      }

      return apply(profileData, 'ready');
    } catch (e: any) {
      console.error('[AuthStore] fetchProfile outer error:', e?.message);
      return apply(null, 'error');
    }
  },
}));

export const initAuthListener = () => {
  return onAuthStateChanged(auth, async (firebaseUser) => {
    const store = useAuthStore.getState();
    store.setFirebaseUser(firebaseUser);

    if (!firebaseUser) {
      fetchSeq++;
      useAuthStore.setState({ profile: null, profileStatus: 'idle' });
      store.setLoading(false);
      useAuthStore.setState({ isInitialized: true });
      return;
    }

    try {
      await store.fetchProfile();

      // Register for push notifications and save Expo token to backend
      try {
        const pushToken = await registerForPushNotificationsAsync();
        if (pushToken && firebaseUser) {
          await usersApi.updateProfile(firebaseUser.uid, { expoPushToken: pushToken });
          console.log('[Notifications] Partner Expo push token registered:', pushToken);
        }
      } catch (notifErr) {
        console.warn('[Notifications] Partner token registration failed:', notifErr);
      }

    } finally {
      store.setLoading(false);
      useAuthStore.setState({ isInitialized: true });
    }
  });
};
