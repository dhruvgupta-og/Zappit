import { apiClient } from './client';
import { Store, College, Banner, MenuItem } from '../types';

export const storesApi = {
  getAll: async (): Promise<Store[]> => {
    const res = await apiClient.get('/api/stores');
    return res.data.stores || res.data;
  },

  getById: async (id: string): Promise<{ store: Store; menu: MenuItem[] }> => {
    const res = await apiClient.get(`/api/stores/${id}`);
    return { store: res.data.store, menu: res.data.menu || [] };
  },

  getColleges: async (): Promise<College[]> => {
    const res = await apiClient.get('/api/stores/colleges/all');
    return res.data.colleges || res.data;
  },

  search: async (q: string, collegeId?: string): Promise<SearchResult> => {
    const res = await apiClient.get('/api/stores/search', { params: { q, college_id: collegeId || 'all' } });
    return { dishes: res.data.dishes || [], stores: res.data.stores || [], trending: res.data.trending || [] };
  },

  getActiveBanners: async (): Promise<Banner[]> => {
    const res = await apiClient.get('/api/stores/banners/active');
    const banners = res.data.banners || res.data;
    return (banners as Banner[]).filter((b) => b.active !== false);
  },
};

export interface SearchDish {
  id: string;
  name: string;
  price: number;
  isVeg: boolean;
  image?: string | null;
  is_available: boolean;
  store_id: string;
  store_name: string;
  store_open: boolean;
  delivery_time_mins?: string;
}

export interface SearchResult {
  dishes: SearchDish[];
  stores: { id: string; name: string; image?: string | null; is_open: boolean; delivery_time_mins?: string }[];
  trending: string[];
}
