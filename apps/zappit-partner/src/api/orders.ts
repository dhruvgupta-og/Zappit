import { apiClient } from './client';

export const ordersApi = {
  getOrders: async (storeId?: string) => {
    const url = storeId ? `/api/orders?store_id=${storeId}` : '/api/orders';
    const res = await apiClient.get(url);
    return res.data;
  },

  updateOrderStatus: async (orderId: string, status: string, extraData?: { prep_time_mins?: number }) => {
    const res = await apiClient.patch(`/api/orders/${orderId}/status`, {
      order_status: status,
      ...(extraData || {}),
    });
    return res.data;
  },

  verifyOtp: async (orderId: string, otp: string) => {
    const res = await apiClient.post(`/api/orders/${orderId}/verify-otp`, { otp });
    return res.data;
  },

  sendStatusNotification: async (orderId: string, status: string) => {
    try {
      await apiClient.post('/api/send-status-notification', { orderId, status });
    } catch {
      // Non-critical — don't block on notification failure
    }
  },

  // Server-computed metrics (IST days). range: today | yesterday | week | month | 7d | 30d | all
  getStoreStats: async (range: string, storeId?: string) => {
    const res = await apiClient.get('/api/stats/store', { params: { range, ...(storeId ? { storeId } : {}) } });
    return res.data;
  },

  getDeliveryStats: async (range: string) => {
    const res = await apiClient.get('/api/stats/delivery', { params: { range } });
    return res.data;
  },

  // Rider's live position, shown to the customer while an order is on the way
  sendRiderLocation: async (lat: number, lng: number) => {
    await apiClient.post('/api/orders/rider-location', { lat, lng });
  },

  // Payout statement for IST days [from, to] (YYYY-MM-DD). Admins pass storeId.
  getStoreStatement: async (from: string, to: string, storeId?: string) => {
    const res = await apiClient.get('/api/stats/store/statement', { params: { from, to, ...(storeId ? { storeId } : {}) } });
    return res.data;
  },
};
