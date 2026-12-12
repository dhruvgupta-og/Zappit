const express = require('express');
const router = express.Router();
const razorpay = require('./razorpay');
const crypto = require('crypto');
const { Resend } = require('resend');
const { admin } = require('../../firebase');
const Coupon = require('../../models/Coupon');
const Order = require('../../models/Order');
const User = require('../../models/User');
const Store = require('../../models/Store');
const mongoose = require('mongoose');

const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

// Escape HTML special chars before interpolating into email templates
function escapeHtml(str) {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// Status → notification message map
const STATUS_MESSAGES = {
  preparing:        { title: '⚡ Order Accepted!',         body: 'Your order at Zappit is now being prepared by the store. Hang tight!' },
  ready:            { title: '🍱 Order Ready!',             body: 'Your order is packed and ready for pickup by the delivery partner.' },
  out_for_delivery: { title: '🛵 Out for Delivery!',       body: 'Your order has been picked up! Share your OTP with the delivery partner upon arrival.' },
  delivered:        { title: '✅ Order Delivered!',         body: 'Your order has been delivered. Enjoy your meal! Thanks for ordering with Zappit 🎉' },
  cancelled:        { title: '❌ Order Cancelled',           body: 'Unfortunately your order has been cancelled. Please contact support if this was unexpected.' },
};

// Helper: send Expo push notifications to store owner(s) for new orders
async function notifyStoreOwners(orders) {
  try {
    const https = require('https');
    const Staff = require('../../models/Staff');
    const tokens = [];

    for (const order of orders) {
      if (!order.store_id) continue;
      const staffMembers = await Staff.find({ store_id: order.store_id });
      for (const staff of staffMembers) {
        const storeUser = await User.findById(staff._id).select('expoPushToken');
        if (storeUser && storeUser.expoPushToken && storeUser.expoPushToken.startsWith('ExponentPushToken')) {
          tokens.push({
            token: storeUser.expoPushToken,
            storeName: order.store_name || 'Your Store',
            total: order.total_amount || 0,
          });
        }
      }
    }

    if (tokens.length === 0) return;

    const messages = tokens.map(t => ({
      to: t.token,
      title: '\u{1F6CD}\uFE0F New Order Received!',
      body: `A new order of \u20B9${t.total} was placed at ${t.storeName}. Check the Orders tab now!`,
      sound: 'default',
      priority: 'high',
      data: { type: 'new_order' },
    }));

    const postData = JSON.stringify(messages);
    await new Promise((resolve) => {
      const options = {
        hostname: 'exp.host',
        path: '/--/api/v2/push/send',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'Accept-Encoding': 'gzip, deflate',
        },
      };
      const expoReq = https.request(options, (r) => {
        let data = '';
        r.on('data', chunk => data += chunk);
        r.on('end', () => resolve(data));
      });
      expoReq.on('error', (e) => { console.warn('[notifyStoreOwners] Push error:', e.message); resolve(null); });
      expoReq.write(postData);
      expoReq.end();
    });
    console.log(`[notifyStoreOwners] Sent ${messages.length} notification(s) to store owners.`);
  } catch (e) {
    console.warn('[notifyStoreOwners] Non-fatal error:', e.message);
  }
}

// POST /api/send-status-notification
router.post('/send-status-notification', async (req, res) => {
  try {
    const { orderId, status } = req.body;

    if (!orderId || !status) {
      return res.status(400).json({ success: false, error: 'orderId and status are required' });
    }

    const msg = STATUS_MESSAGES[status];
    if (!msg) {
      return res.status(400).json({ success: false, error: `Unknown status: ${status}` });
    }

    // 1. Fetch order to get user_id and verify ownership
    const order = await Order.findById(orderId);
    if (!order) {
      return res.status(404).json({ success: false, error: 'Order not found' });
    }

    // Security check: Only staff can send notifications, and they must own the store/college
    const isStaff = ['admin', 'store_owner', 'delivery'].includes(req.user?.role);
    if (!isStaff) {
      return res.status(403).json({ success: false, error: 'Forbidden: Staff only' });
    }
    if (req.user.role === 'store_owner' && order.store_id !== req.user.staff_store_id) {
      return res.status(403).json({ success: false, error: 'Forbidden: Order not from your store' });
    }
    if (req.user.role === 'delivery' && order.college_id !== req.user.staff_college_id) {
      return res.status(403).json({ success: false, error: 'Forbidden: Order not to your college' });
    }

    const userId = order.user_id;

    if (!userId) {
      return res.status(200).json({ success: false, skipped: true, error: 'No user_id on order — cannot send push' });
    }

    // 2. Fetch user to check both expoPushToken (Mobile App) and fcmToken (Web)
    const user = await User.findById(userId);
    if (!user) {
      return res.status(200).json({ success: false, skipped: true, error: 'User not found in MongoDB' });
    }
    const { expoPushToken, fcmToken } = user;

    if (!expoPushToken && !fcmToken) {
      return res.status(200).json({ success: false, skipped: true, error: 'User has no push token (neither Expo nor FCM)' });
    }

    let expoSuccess = false;
    let fcmSuccess = false;

    // 3. Send Mobile Expo Push Notification if user has expoPushToken
    if (expoPushToken && expoPushToken.startsWith('ExponentPushToken')) {
      try {
        const https = require('https');
        const expoMessage = [{
          to: expoPushToken,
          title: msg.title,
          body: msg.body,
          sound: 'default',
          priority: 'high',
          channelId: 'default',
          data: {
            orderId,
            status,
            type: 'order_status',
          },
        }];

        const postData = JSON.stringify(expoMessage);
        await new Promise((resolve) => {
          const options = {
            hostname: 'exp.host',
            path: '/--/api/v2/push/send',
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Accept': 'application/json',
              'Accept-Encoding': 'gzip, deflate',
            },
          };
          const expoReq = https.request(options, (r) => {
            let data = '';
            r.on('data', chunk => data += chunk);
            r.on('end', () => {
              console.log(`[Zappit Expo Push] Sent to ${expoPushToken} for order ${orderId}:`, data);
              expoSuccess = true;
              resolve(data);
            });
          });
          expoReq.on('error', (e) => {
            console.warn('[Zappit Expo Push] Send error:', e.message);
            resolve(null);
          });
          expoReq.write(postData);
          expoReq.end();
        });
      } catch (expoErr) {
        console.error('[Zappit Expo Push] Exception sending notification:', expoErr);
      }
    }

    // 4. Send Web FCM Push Notification if user has fcmToken
    let fcmResponse = null;
    if (fcmToken) {
      try {
        const message = {
          token: fcmToken,
          notification: {
            title: msg.title,
            body: msg.body,
          },
          webpush: {
            notification: {
              icon: 'https://zappit-dun.vercel.app/zappit-icon.png',
              badge: 'https://zappit-dun.vercel.app/zappit-icon.png',
              requireInteraction: false,
            },
            fcmOptions: {
              link: 'https://zappit-dun.vercel.app/orders',
            },
          },
          data: {
            orderId,
            status,
            click_action: 'https://zappit-dun.vercel.app/orders',
          },
        };

        fcmResponse = await admin.messaging().send(message);
        console.log(`[Zappit FCM] Push sent for order ${orderId} → status: ${status} | FCM response:`, fcmResponse);
        fcmSuccess = true;
      } catch (fcmErr) {
        console.error('[Zappit FCM] FCM send error:', fcmErr);
      }
    }

    return res.status(200).json({
      success: expoSuccess || fcmSuccess,
      message: 'Push notification processed',
      expoSent: expoSuccess,
      fcmSent: fcmSuccess,
      fcmResponse
    });
  } catch (err) {
    console.error('[Zappit Notification] send-status-notification error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/create-order
router.post('/create-order', async (req, res) => {
  try {
    const { items, coupon_code, address, college_id, additionalNote } = req.body;

    if (!items || !items.length) {
      return res.status(400).json({ success: false, error: 'Items are required' });
    }
    // H1: Cap cart size to prevent DoS via sequential DB lookups
    if (items.length > 50) {
      return res.status(400).json({ success: false, error: 'Cart cannot exceed 50 items' });
    }
    // M2: Cap address length
    if (address && address.length > 500) {
      return res.status(400).json({ success: false, error: 'Address too long (max 500 chars)' });
    }
    // M1: Cap coupon code length
    if (coupon_code && coupon_code.length > 30) {
      return res.status(400).json({ success: false, error: 'Invalid coupon code' });
    }

    const MenuItem = require('../../models/MenuItem');
    const Config = require('../../models/Config');

    // NEW: Batch fetch menu items
    const itemIds = items.map(item => item.id || item._id);
    const queryIds = [];
    itemIds.forEach(id => {
      if (!id) return;
      const idStr = id.toString();
      queryIds.push(idStr);
      if (mongoose.Types.ObjectId.isValid(idStr)) {
        try { queryIds.push(new mongoose.Types.ObjectId(idStr)); } catch (_) {}
      }
    });
    const dbItems = await MenuItem.find({ _id: { $in: queryIds } });
    const dbItemMap = new Map();
    dbItems.forEach(dbItem => {
      dbItemMap.set(dbItem._id.toString(), dbItem);
    });

    // 1. Calculate subtotal securely from DB
    let subtotal = 0;
    const itemsByStore = {};
    for (const item of items) {
      const itemIdStr = (item.id || item._id).toString();
      const dbItem = dbItemMap.get(itemIdStr);
      if (!dbItem) {
        return res.status(400).json({ success: false, error: `Item not found: ${item.name}` });
      }
      // H2: Validate qty — must be positive integer, max 100 per item
      const qty = Number(item.qty);
      if (!Number.isInteger(qty) || qty < 1 || qty > 100) {
        return res.status(400).json({ success: false, error: `Invalid quantity for item: must be between 1 and 100` });
      }
      const itemPrice = dbItem.price;
      subtotal += itemPrice * qty;

      // Group for DB order creation — use trusted DB values only (Fix: XSS #3a)
      if (!itemsByStore[dbItem.store_id]) itemsByStore[dbItem.store_id] = [];
      itemsByStore[dbItem.store_id].push({
        id: dbItem._id.toString(),
        name: dbItem.name,          // from DB, not client
        price: itemPrice,           // from DB, not client
        qty: qty,
        storeName: dbItem.store_name || item.storeName || 'Campus Store'
      });
    }

    // 2. Apply coupon securely
    let discount = 0;
    let validCoupon = null;
    if (coupon_code) {
      const c = await Coupon.findOne({ code: coupon_code.toUpperCase(), active: true });
      if (c) {
         if (c.once_per_user && req.user) {
            const user = await User.findById(req.user.uid);
            if (!user || !user.used_coupons?.includes(c.code)) {
               discount = Math.round((subtotal * c.discount_percent) / 100);
               validCoupon = c;
            }
         } else {
            discount = Math.round((subtotal * c.discount_percent) / 100);
            validCoupon = c;
         }
      }
    }

    // 3. Add Config fees (supports flat and percent types)
    let totalFees = 0;
    let feesBreakdown = [];
    const feesConfig = await Config.findById('fees');
    if (feesConfig && feesConfig.list) {
       feesConfig.list.forEach(f => {
         const feeAmt = f.type === 'percent'
           ? Math.round((subtotal * Number(f.value)) / 100)
           : Number(f.value);
         totalFees += feeAmt;
         feesBreakdown.push({ name: f.name, type: f.type || 'flat', value: f.value, amount: feeAmt });
       });
    }

    const amountToPay = Math.max(1, Math.round(subtotal - discount + totalFees));
    const amountInPaise = amountToPay * 100;

    if (!razorpay) {
      return res.status(503).json({ success: false, error: 'Payment service unavailable' });
    }

    // 4. Create Razorpay Order
    const options = {
      amount: amountInPaise,
      currency: "INR",
      receipt: `order_${Date.now()}`,
    };

    const razorpayOrder = await razorpay.orders.create(options);

    // 5. Fetch User to populate name and phone
    let orderUserName = 'Guest';
    let orderUserPhone = '';
    if (req.user?.uid) {
      const dbUser = await require('../../models/User').findById(req.user.uid);
      if (dbUser) {
        orderUserName = dbUser.name || 'Guest';
        orderUserPhone = dbUser.phone || '';
      }
    }

    // 6. Create Pending Orders in MongoDB immediately
    const orderIds = [];
    const deliveryOtp = Math.floor(1000 + Math.random() * 9000).toString();
    
    let remainingDiscount = discount;
    const storeCount = Object.keys(itemsByStore).length;
    let storeIndex = 0;

    let isFirstStore = true;
    for (const [storeId, storeItems] of Object.entries(itemsByStore)) {
      storeIndex++;
      const storeName = storeItems[0].storeName || 'Campus Store';
      const storeSubtotal = storeItems.reduce((sum, i) => sum + (i.price * i.qty), 0);
      const storeTotalFees = isFirstStore ? totalFees : 0; // Assign fees to first order only
      
      let storeDiscount = 0;
      if (validCoupon) {
        if (storeIndex === storeCount) {
          storeDiscount = remainingDiscount; // Ensure remainder exact match
        } else {
          storeDiscount = Math.round((storeSubtotal * validCoupon.discount_percent) / 100);
          remainingDiscount -= storeDiscount;
        }
      }
      
      const store = await Store.findById(storeId);
      const actualCollegeId = store && store.college_id ? store.college_id : (college_id || 'unknown');
      const actualCollegeName = store && store.college_name ? store.college_name : '';
      
      const newOrder = new Order({
        _id: new mongoose.Types.ObjectId().toString(),
        user_id: req.user?.uid || 'guest_user',
        user_name: orderUserName,
        user_phone: orderUserPhone,
        college_id: actualCollegeId,
        college_name: actualCollegeName,
        store_id: storeId,
        store_name: storeName,
        items: storeItems,
        total_amount: Math.max(0, storeSubtotal + storeTotalFees - storeDiscount),
        discount_amount: storeDiscount,
        coupon_applied: validCoupon ? validCoupon.code : null,
        address: address || '',
        payment_status: 'pending',
        order_status: 'pending',
        additional_note: additionalNote,
        delivery_otp: deliveryOtp,
        razorpay_order_id: razorpayOrder.id, // Link for verify-payment
        created_at: new Date().toISOString()
      });
      await newOrder.save();
      orderIds.push(newOrder._id);
      isFirstStore = false;
    }

    res.status(200).json({
      success: true,
      order_id: razorpayOrder.id,
      amount: razorpayOrder.amount,
      currency: razorpayOrder.currency,
      key_id: process.env.RAZORPAY_KEY_ID,
      db_order_ids: orderIds,
      fees_breakdown: feesBreakdown
    });
  } catch (err) {
    console.error('Create Order Error:', err);
    res.status(500).json({ success: false, error: err.message || 'Error creating order' });
  }
});

// POST /api/verify-payment
router.post('/verify-payment', async (req, res) => {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ success: false, verified: false, error: 'Missing required payment verification fields' });
    }

    // ── SAFETY GUARD: Check DB is healthy before touching any orders ──
    // If DB is down here, Razorpay already captured the money.
    // We return 503 so the app knows to retry — money is safe in Razorpay.
    if (global._isDBHealthy && !global._isDBHealthy()) {
      console.error('[verify-payment] DB is DOWN during payment verification! razorpay_order_id:', razorpay_order_id, 'payment_id:', razorpay_payment_id);
      return res.status(503).json({
        success: false,
        verified: false,
        retryable: true,
        error: 'Database temporarily unavailable. Your payment is safe — please retry in 30 seconds or contact support with your payment ID: ' + razorpay_payment_id,
      });
    }

    const secret = process.env.RAZORPAY_KEY_SECRET;
    if (!secret) {
      return res.status(503).json({ success: false, error: 'Razorpay secret not configured' });
    }

    // 1. Verify HMAC Signature
    const hmac = crypto.createHmac('sha256', secret);
    hmac.update(razorpay_order_id + "|" + razorpay_payment_id);
    const generated_signature = hmac.digest('hex');

    if (generated_signature !== razorpay_signature) {
      return res.status(400).json({ success: false, verified: false, error: 'Signature mismatch' });
    }

    // 2. Fetch payment from Razorpay to confirm capture and amount
    const payment = await razorpay.payments.fetch(razorpay_payment_id);
    if (payment.status !== 'captured') {
      // Flag the order if payment not captured
      await Order.updateMany(
        { razorpay_order_id: razorpay_order_id },
        { payment_status: 'flagged', payment_transaction_id: razorpay_payment_id }
      );
      return res.status(400).json({ success: false, verified: false, error: 'Payment not captured by Razorpay' });
    }

    // 2a. Fetch the pending orders to verify existence and amount
    const pendingOrders = await Order.find({ razorpay_order_id: razorpay_order_id });
    if (pendingOrders.length === 0) {
      return res.status(404).json({ success: false, verified: false, error: 'No matching order found for this payment' });
    }

    const expectedTotal = pendingOrders.reduce((sum, o) => sum + o.total_amount, 0);
    const expectedPaise = Math.round(expectedTotal * 100);

    if (payment.amount !== expectedPaise) {
      // Flag for amount mismatch
      await Order.updateMany(
        { razorpay_order_id: razorpay_order_id },
        { payment_status: 'flagged', payment_transaction_id: razorpay_payment_id, additional_note: 'Amount mismatch' }
      );
      return res.status(400).json({ success: false, verified: false, error: 'Payment amount mismatch' });
    }

    // 3. Mark orders as paid securely server-side
    // Idempotent: only orders still awaiting payment move to paid/confirmed
    const updatedOrders = await Order.updateMany(
      { razorpay_order_id: razorpay_order_id, payment_status: 'pending' },
      { 
        payment_status: 'paid', 
        order_status: 'confirmed',
        payment_transaction_id: razorpay_payment_id 
      }
    );

    // Fetch the updated orders to return to frontend
    const verifiedOrders = await Order.find({ razorpay_order_id: razorpay_order_id });
    
    // Enforce once_per_user coupon tracking
    if (verifiedOrders.length > 0) {
      const userId = verifiedOrders[0].user_id;
      const couponApplied = verifiedOrders[0].coupon_applied;
      if (userId && userId !== 'guest_user' && couponApplied) {
        await User.findByIdAndUpdate(userId, { $addToSet: { used_coupons: couponApplied } });
      }
    }

    const orderIds = verifiedOrders.map(o => o._id);
    const deliveryOtp = verifiedOrders.length > 0 ? verifiedOrders[0].delivery_otp : null;

    // Notify store owners (non-blocking, best-effort)
    notifyStoreOwners(verifiedOrders).catch(() => {});

    res.status(200).json({ 
      success: true, 
      verified: true, 
      updatedCount: updatedOrders.modifiedCount,
      orderIds: orderIds,
      deliveryOtp: deliveryOtp
    });
  } catch (err) {
    console.error('Razorpay Verification Error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/verify-payment-redirect (For Mobile Browser Redirects)
router.post('/verify-payment-redirect', async (req, res) => {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;
    const frontendUrl = process.env.FRONTEND_URL || 'https://www.zappit.shop';

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.redirect(`${frontendUrl}/payment-callback?error=Missing+payment+fields`);
    }

    const secret = process.env.RAZORPAY_KEY_SECRET;
    if (!secret) {
      return res.redirect(`${frontendUrl}/payment-callback?error=Server+misconfigured`);
    }

    // 1. Verify HMAC Signature
    const hmac = crypto.createHmac('sha256', secret);
    hmac.update(razorpay_order_id + "|" + razorpay_payment_id);
    const generated_signature = hmac.digest('hex');

    if (generated_signature !== razorpay_signature) {
      return res.redirect(`${frontendUrl}/payment-callback?error=Signature+mismatch`);
    }

    // 2. Fetch payment from Razorpay
    const payment = await razorpay.payments.fetch(razorpay_payment_id);
    if (payment.status !== 'captured') {
      await Order.updateMany(
        { razorpay_order_id: razorpay_order_id },
        { payment_status: 'flagged', payment_transaction_id: razorpay_payment_id }
      );
      return res.redirect(`${frontendUrl}/payment-callback?error=Payment+not+captured`);
    }

    // 2a. Confirm the captured amount matches the orders (same check as /verify-payment)
    const redirectOrders = await Order.find({ razorpay_order_id: razorpay_order_id });
    const redirectExpectedPaise = Math.round(redirectOrders.reduce((sum, o) => sum + o.total_amount, 0) * 100);
    if (redirectOrders.length === 0 || payment.amount !== redirectExpectedPaise) {
      return res.redirect(`${frontendUrl}/payment-callback?error=Payment+amount+mismatch`);
    }

    // 3. Mark orders as paid securely server-side
    // Idempotent: only orders still awaiting payment move to paid/confirmed
    await Order.updateMany(
      { razorpay_order_id: razorpay_order_id, payment_status: 'pending' },
      { 
        payment_status: 'paid', 
        order_status: 'confirmed',
        payment_transaction_id: razorpay_payment_id 
      }
    );

    const verifiedOrders = await Order.find({ razorpay_order_id: razorpay_order_id });
    
    // Enforce once_per_user coupon tracking
    if (verifiedOrders.length > 0) {
      const userId = verifiedOrders[0].user_id;
      const couponApplied = verifiedOrders[0].coupon_applied;
      if (userId && userId !== 'guest_user' && couponApplied) {
        await User.findByIdAndUpdate(userId, { $addToSet: { used_coupons: couponApplied } });
      }
    }

    const orderIds = verifiedOrders.map(o => o._id).join(',');

    // Notify store owners (non-blocking, best-effort)
    notifyStoreOwners(verifiedOrders).catch(() => {});

    return res.redirect(`${frontendUrl}/payment-callback?verified=true&transactionId=${razorpay_payment_id}&orderIds=${orderIds}`);

  } catch (err) {
    console.error('Razorpay Redirect Verification Error:', err);
    const frontendUrl = process.env.FRONTEND_URL || 'https://www.zappit.shop';
    return res.redirect(`${frontendUrl}/payment-callback?error=Verification+failed`);
  }
});

// POST /api/send-order-email
router.post('/send-order-email', async (req, res) => {
  try {
    const { orderIds } = req.body;

    if (!orderIds || !Array.isArray(orderIds) || orderIds.length === 0) {
      return res.status(400).json({ success: false, error: 'orderIds array is required' });
    }

    // Fetch orders securely from the database
    const orders = await Order.find({ _id: { $in: orderIds } });
    if (orders.length === 0) {
      return res.status(404).json({ success: false, error: 'Orders not found' });
    }

    // Verify ownership
    const allOwned = orders.every(o => o.user_id === req.user?.uid);
    if (!allOwned && req.user?.role !== 'admin') {
      return res.status(403).json({ success: false, error: 'Forbidden: You do not own all of these orders' });
    }

    const userProfile = await User.findById(req.user.uid);
    const email = req.user?.email || userProfile?.email;
    if (!email) {
      return res.status(400).json({ success: false, error: 'Authenticated user has no email address' });
    }

    // Reconstruct payload from trusted DB records
    const items = orders.map(o => o.items).flat();
    const subtotal = items.reduce((sum, item) => sum + (Number(item.price) * Number(item.qty)), 0);
    const totalAmount = orders.reduce((sum, o) => sum + o.total_amount, 0);
    const discountAmount = orders.reduce((sum, o) => sum + o.discount_amount, 0);
    const deliveryOtp = orders[0].delivery_otp;
    const address = orders[0].address;
    const appliedCoupon = orders.find(o => o.coupon_applied)?.coupon_applied;
    const calculatedFees = Math.max(0, totalAmount + discountAmount - subtotal);

    const itemsHtml = items.map(item => `
      <tr style="border-bottom: 1px solid #f3f4f6;">
        <td style="padding: 12px 0; font-size: 15px; color: #1f2937;">
          <span style="font-weight: 600;">${escapeHtml(item.name)}</span>
          <span style="color: #6b7280; margin-left: 6px;">x${escapeHtml(item.qty)}</span>
        </td>
        <td style="padding: 12px 0; font-size: 14px; color: #6b7280; text-align: center;">${escapeHtml(item.storeName || 'Store')}</td>
        <td style="padding: 12px 0; font-size: 15px; color: #1f2937; text-align: right; font-weight: 500;">₹${Number(item.price) * Number(item.qty)}</td>
      </tr>
    `).join('');

    let feesHtml = '';
    if (calculatedFees > 0) {
      feesHtml = `
        <tr>
          <td colspan="2" style="padding: 6px 0; font-size: 14px; color: #4b5563;">Taxes & Platform Fees</td>
          <td style="padding: 6px 0; font-size: 14px; color: #4b5563; text-align: right;">₹${calculatedFees}</td>
        </tr>
      `;
    }

    let discountHtml = '';
    if (discountAmount > 0) {
      discountHtml = `
        <tr style="color: #10b981;">
          <td colspan="2" style="padding: 6px 0; font-size: 14px; font-weight: 500;">Discount ${appliedCoupon ? `(${appliedCoupon})` : ''}</td>
          <td style="padding: 6px 0; font-size: 14px; text-align: right; font-weight: 600;">-₹${discountAmount}</td>
        </tr>
      `;
    }

    const htmlContent = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Order Confirmed - Zappit</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f3f4f6; margin: 0; padding: 0; -webkit-font-smoothing: antialiased;">
  <div style="width: 100%; background-color: #f3f4f6; padding: 40px 0;">
    <div style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 16px; overflow: hidden; box-shadow: 0 10px 15px -3px rgba(0, 0, 0, 0.05), 0 4px 6px -2px rgba(0, 0, 0, 0.025); border: 1px solid #e5e7eb;">
      
      <!-- Brand Header -->
      <div style="background: linear-gradient(135deg, #FFC107 0%, #FF9800 100%); padding: 35px 30px; text-align: center;">
        <h1 style="font-size: 30px; font-weight: 900; color: #ffffff; letter-spacing: 2px; margin: 0; text-shadow: 0 2px 4px rgba(0,0,0,0.1);">⚡ ZAPPIT</h1>
        <p style="color: rgba(255, 255, 255, 0.95); font-size: 14px; font-weight: 500; margin: 6px 0 0 0; letter-spacing: 0.5px;">Campus Delivery, Instantly</p>
      </div>

      <!-- Main Receipt Card -->
      <div style="padding: 40px 30px;">
        <h2 style="color: #111827; font-size: 22px; font-weight: 700; margin-top: 0; margin-bottom: 8px;">Order Confirmed! 🎉</h2>
        <p style="color: #4b5563; font-size: 15px; line-height: 1.6; margin: 0 0 30px 0;">
          Hi there! Your payment was processed successfully. The store is preparing your items. You can find your delivery OTP and receipt below.
        </p>
        
        <!-- OTP Card -->
        <div style="background-color: #fffbeb; border: 2px dashed #fcd34d; border-radius: 12px; padding: 24px; text-align: center; margin-bottom: 35px;">
          <div style="font-size: 12px; text-transform: uppercase; letter-spacing: 2px; color: #b45309; font-weight: 700; margin-bottom: 8px;">Share this OTP with your Delivery Partner</div>
          <div style="font-size: 42px; font-weight: 900; color: #d97706; letter-spacing: 6px; margin: 0; line-height: 1;">${deliveryOtp}</div>
        </div>
        
        <!-- Items Table -->
        <div style="font-size: 13px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; color: #9ca3af; border-bottom: 2px solid #f3f4f6; padding-bottom: 8px; margin-bottom: 12px;">Items Ordered</div>
        <table style="width: 100%; border-collapse: collapse; margin-bottom: 24px;">
          <tbody>
            ${itemsHtml}
            <tr>
              <td colspan="2" style="padding: 12px 0 6px 0; font-size: 14px; color: #4b5563;">Subtotal</td>
              <td style="padding: 12px 0 6px 0; font-size: 14px; color: #4b5563; text-align: right;">₹${subtotal}</td>
            </tr>
            ${feesHtml}
            ${discountHtml}
            <tr style="border-top: 2px solid #f3f4f6;">
              <td colspan="2" style="padding: 16px 0 0 0; font-size: 18px; font-weight: 800; color: #111827;">Total Amount Paid</td>
              <td style="padding: 16px 0 0 0; font-size: 18px; font-weight: 800; color: #111827; text-align: right;">₹${totalAmount}</td>
            </tr>
          </tbody>
        </table>
        
        <!-- Metadata Info Section -->
        <div style="border-top: 1px solid #e5e7eb; padding-top: 25px; margin-top: 30px;">
          <table style="width: 100%; border-collapse: collapse;">
            <tr>
              <td style="width: 50%; vertical-align: top; padding-right: 15px;">
                <div style="font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; color: #9ca3af; margin-bottom: 4px;">Delivery Address</div>
                <div style="font-size: 14px; color: #374151; line-height: 1.5; font-weight: 500;">${escapeHtml(address)}</div>
              </td>
              <td style="width: 50%; vertical-align: top;">
                <div style="font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; color: #9ca3af; margin-bottom: 4px;">Order ID</div>
                <div style="font-size: 20px; color: #111827; font-family: monospace; font-weight: 900; letter-spacing: 2px;">${orderIds.map(id => '#' + id.slice(-6).toUpperCase()).join(', ')}</div>
                <div style="font-size: 11px; color: #9ca3af; margin-top: 4px; word-break: break-all;">${orderIds.join(', ')}</div>
              </td>
            </tr>
          </table>
        </div>

      </div>
      
      <!-- Footer -->
      <div style="background-color: #f9fafb; padding: 24px 30px; text-align: center; border-top: 1px solid #e5e7eb; font-size: 12px; color: #9ca3af; line-height: 1.5;">
        <p style="margin: 0 0 6px 0; font-weight: 600; color: #6b7280;">Thank you for ordering with Zappit!</p>
        <p style="margin: 0;">If you have any questions, reach out to us at <a href="mailto:zappit.shop@gmail.com" style="color: #ff9800; text-decoration: none; font-weight: 600;">support@zappit.shop</a></p>
      </div>

    </div>
  </div>
</body>
</html>
    `;

    if (resend) {
      console.log('[Zappit Debug] Sending order receipt email to:', email);
      let emailResponse;
      const primaryFrom = process.env.RESEND_FROM_EMAIL || 'Zappit <orders@zappit.shop>';
      try {
        emailResponse = await resend.emails.send({
          from: primaryFrom,
          to: email,
          subject: `⚡ Zappit Order Confirmed - OTP: ${deliveryOtp}`,
          html: htmlContent
        });
      } catch (primaryErr) {
        console.warn('[Zappit Email Warning] Failed with primary from address, retrying with onboarding@resend.dev:', primaryErr.message);
        emailResponse = await resend.emails.send({
          from: 'Zappit <onboarding@resend.dev>',
          to: email,
          subject: `⚡ Zappit Order Confirmed - OTP: ${deliveryOtp}`,
          html: htmlContent
        });
      }
      console.log('[Zappit] Resend Email sent response:', email, emailResponse);
      return res.status(200).json({ success: true, message: `Email sent successfully to ${email}`, data: emailResponse });
    } else {
      console.log('========================================================================');
      console.log('[Zappit] MOCK EMAIL SENT (RESEND_API_KEY is missing or unconfigured)');
      console.log(`To: ${email}`);
      console.log(`Subject: ⚡ Zappit Order Confirmed - OTP: ${deliveryOtp}`);
      console.log(`Order IDs: ${orderIds.join(', ')}`);
      console.log(`Total Paid: ₹${totalAmount}`);
      console.log('========================================================================');
      return res.status(200).json({ 
        success: true, 
        message: 'Mock email logged to server console (RESEND_API_KEY missing)',
        mocked: true 
      });
    }

  } catch (err) {
    console.error('Send Order Email Error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/send-welcome-email
router.post('/send-welcome-email', async (req, res) => {
  try {
    // Fetch trusted profile from MongoDB
    const userProfile = await User.findById(req.user.uid);
    // Use body fields as fallback (race condition: profile saved just before this call)
    const email = req.user?.email || userProfile?.email || req.body?.email;
    if (!email) {
      return res.status(400).json({ success: false, error: 'Authenticated user has no email address' });
    }

    const name = userProfile?.name || req.body?.name || req.user?.name || 'there';
    const college = userProfile?.college_name || userProfile?.college || req.body?.college || '';

    const htmlContent = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Welcome to Zappit!</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f3f4f6; margin: 0; padding: 0; -webkit-font-smoothing: antialiased;">
  <div style="width: 100%; background-color: #f3f4f6; padding: 40px 0;">
    <div style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 16px; overflow: hidden; box-shadow: 0 10px 15px -3px rgba(0, 0, 0, 0.05), 0 4px 6px -2px rgba(0, 0, 0, 0.025); border: 1px solid #e5e7eb;">
      
      <!-- Gradient Header -->
      <div style="background: linear-gradient(135deg, #FFC107 0%, #FF9800 100%); padding: 45px 30px; text-align: center;">
        <div style="font-size: 48px; margin-bottom: 10px;">⚡</div>
        <h1 style="font-size: 32px; font-weight: 900; color: #ffffff; letter-spacing: 1px; margin: 0; text-shadow: 0 2px 4px rgba(0,0,0,0.1);">Welcome to Zappit!</h1>
        <p style="color: rgba(255, 255, 255, 0.95); font-size: 16px; font-weight: 500; margin: 8px 0 0 0; letter-spacing: 0.5px;">Your campus favorites, delivered instantly.</p>
      </div>

      <!-- Content -->
      <div style="padding: 40px 30px;">
        <h2 style="color: #111827; font-size: 22px; font-weight: 700; margin-top: 0; margin-bottom: 12px;">Hi ${escapeHtml(name)},</h2>
        <p style="color: #4b5563; font-size: 16px; line-height: 1.6; margin: 0 0 24px 0;">
          We are thrilled to welcome you to the Zappit family! Zappit brings your favorite campus cafes, stores, and snacks directly to you at <strong>${escapeHtml(college)}</strong>.
        </p>

        <!-- Feature Cards -->
        <div style="background-color: #f9fafb; border-radius: 12px; padding: 20px; border: 1px solid #f3f4f6; margin-bottom: 30px;">
          <div style="font-size: 14px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; color: #9ca3af; margin-bottom: 15px;">What you can do now</div>
          
          <table style="width: 100%; border-collapse: collapse;">
            <tr style="vertical-align: top;">
              <td style="font-size: 20px; padding-right: 12px; padding-bottom: 16px; width: 30px;">🍔</td>
              <td style="padding-bottom: 16px;">
                <strong style="color: #111827; font-size: 15px; display: block;">Order from Campus Cafes</strong>
                <span style="color: #6b7280; font-size: 14px; margin-top: 2px; display: block;">Skip the queues. Get hot food, beverages, and groceries.</span>
              </td>
            </tr>
            <tr style="vertical-align: top;">
              <td style="font-size: 20px; padding-right: 12px; padding-bottom: 16px;">⚡</td>
              <td style="padding-bottom: 16px;">
                <strong style="color: #111827; font-size: 15px; display: block;">Ultra-fast Campus Delivery</strong>
                <span style="color: #6b7280; font-size: 14px; margin-top: 2px; display: block;">Delivered to your block, library, or campus gate in minutes.</span>
              </td>
            </tr>
            <tr style="vertical-align: top;">
              <td style="font-size: 20px; padding-right: 12px;">📱</td>
              <td>
                <strong style="color: #111827; font-size: 15px; display: block;">Live Order Tracking</strong>
                <span style="color: #6b7280; font-size: 14px; margin-top: 2px; display: block;">Track your delivery agent live with secure OTP validation.</span>
              </td>
            </tr>
          </table>
        </div>

        <!-- Special Welcome Offer -->
        <div style="background: linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%); border: 1px solid #fde68a; border-radius: 12px; padding: 24px; text-align: center; margin-bottom: 30px;">
          <div style="font-size: 12px; text-transform: uppercase; letter-spacing: 2px; color: #b45309; font-weight: 700; margin-bottom: 6px;">Your Welcome Gift 🎁</div>
          <div style="font-size: 20px; font-weight: 800; color: #78350f; margin-bottom: 4px;">Get 10% Off Your First Order</div>
          <p style="color: #92400e; font-size: 14px; margin: 0 0 16px 0;">Apply the coupon code below at checkout</p>
          <div style="display: inline-block; background-color: #ffffff; border: 2px dashed #f59e0b; border-radius: 8px; padding: 10px 20px; font-family: monospace; font-size: 18px; font-weight: 800; color: #d97706; letter-spacing: 1px;">WELCOME10</div>
        </div>

        <!-- CTA Button -->
        <div style="text-align: center; margin-bottom: 10px;">
          <a href="https://zappit-dun.vercel.app" style="display: inline-block; background: linear-gradient(135deg, #FFC107 0%, #FF9800 100%); color: #ffffff; font-size: 16px; font-weight: 700; text-decoration: none; padding: 16px 32px; border-radius: 12px; box-shadow: 0 4px 6px -1px rgba(245, 158, 11, 0.4), 0 2px 4px -1px rgba(245, 158, 11, 0.2); font-family: inherit;">Explore Campus Stores ➔</a>
        </div>
      </div>
      
      <!-- Footer -->
      <div style="background-color: #f9fafb; padding: 24px 30px; text-align: center; border-top: 1px solid #e5e7eb; font-size: 12px; color: #9ca3af; line-height: 1.5;">
        <p style="margin: 0 0 6px 0; font-weight: 600; color: #6b7280;">Welcome to the fast lane!</p>
        <p style="margin: 0;">If you have any questions, reach out to us at <a href="mailto:zappit.shop@gmail.com" style="color: #ff9800; text-decoration: none; font-weight: 600;">support@zappit.shop</a></p>
      </div>

    </div>
  </div>
</body>
</html>
    `;

    if (resend) {
      console.log('[Zappit Debug] Sending welcome email to:', email);
      let emailResponse;
      const primaryFrom = process.env.RESEND_FROM_EMAIL || 'Zappit <hello@zappit.shop>';
      try {
        emailResponse = await resend.emails.send({
          from: primaryFrom,
          to: email,
          subject: `⚡ Welcome to Zappit, ${name}!`,
          html: htmlContent
        });
      } catch (primaryErr) {
        console.warn('[Zappit Email Warning] Failed with primary from address, retrying with onboarding@resend.dev:', primaryErr.message);
        emailResponse = await resend.emails.send({
          from: 'Zappit <onboarding@resend.dev>',
          to: email,
          subject: `⚡ Welcome to Zappit, ${name}!`,
          html: htmlContent
        });
      }
      console.log('[Zappit] Resend Welcome Email sent response to:', email, emailResponse);
      return res.status(200).json({ success: true, message: `Welcome email sent successfully to ${email}`, data: emailResponse });
    } else {
      console.log('========================================================================');
      console.log('[Zappit] MOCK WELCOME EMAIL SENT (RESEND_API_KEY is missing or unconfigured)');
      console.log(`To: ${email}`);
      console.log(`Subject: ⚡ Welcome to Zappit, ${name}!`);
      console.log(`College: ${college}`);
      console.log('========================================================================');
      return res.status(200).json({ 
        success: true, 
        message: 'Mock welcome email logged to server console (RESEND_API_KEY missing)',
        mocked: true 
      });
    }

  } catch (err) {
    console.error('Send Welcome Email Error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/get-coupons - MongoDB only
router.get('/get-coupons', async (req, res) => {
  try {
    const mongoCoupons = await Coupon.find({});
    const coupons = mongoCoupons.map(c => ({
      id: c._id.toString(),
      code: c.code,
      discount_percent: c.discount_percent,
      discount: c.discount !== undefined ? c.discount : c.discount_percent,
      type: c.type || 'percent',
      minOrder: c.min_order || 0,
      maxUses: c.max_uses,
      college_id: c.college_id,
      once_per_user: c.once_per_user,
      active: c.active,
      created_at: c.createdAt,
      updated_at: c.updatedAt
    }));
    return res.status(200).json({ success: true, coupons, source: 'mongodb' });
  } catch (err) {
    console.error('[Zappit Coupon] get-coupons error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/verify-coupon - MongoDB only
router.post('/verify-coupon', async (req, res) => {
  try {
    const { code } = req.body;
    if (!code) {
      return res.status(400).json({ success: false, error: 'code is required' });
    }
    const codeToQuery = code.toUpperCase().trim();
    const c = await Coupon.findOne({ code: codeToQuery, active: true });
    if (!c) {
      return res.status(404).json({ success: false, error: 'Coupon not found or inactive' });
    }
    const coupon = {
      id: c._id.toString(),
      code: c.code,
      discount_percent: c.discount_percent,
      college_id: c.college_id,
      once_per_user: c.once_per_user,
      active: c.active,
      created_at: c.createdAt,
      updated_at: c.updatedAt
    };
    return res.status(200).json({ success: true, coupon, source: 'mongodb' });
  } catch (err) {
    console.error('[Zappit Coupon] verify-coupon error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/save-coupon
// POST /api/save-coupon - MongoDB only
router.post('/save-coupon', async (req, res) => {
  try {
    if (!req.user || req.user.role !== 'admin') {
      return res.status(403).json({ success: false, error: 'Forbidden: Admins only' });
    }
    const { id, code, discount_percent, discount, type, minOrder, maxUses, college_id, once_per_user, active } = req.body;
    const resolvedDiscount = discount_percent !== undefined && discount_percent !== ''
      ? Number(discount_percent)
      : (discount !== undefined && discount !== '' ? Number(discount) : undefined);

    if (!code || resolvedDiscount === undefined || isNaN(resolvedDiscount)) {
      return res.status(400).json({ success: false, error: 'code and discount are required' });
    }
    const mongoData = {
      code: code.toUpperCase().trim(),
      discount_percent: resolvedDiscount,
      discount: resolvedDiscount,
      type: type || 'percent',
      min_order: Number(minOrder || 0),
      max_uses: maxUses ? Number(maxUses) : undefined,
      college_id: college_id || 'all',
      once_per_user: once_per_user !== false,
      active: active !== false,
    };
    let mongoCoupon;
    if (id) {
      mongoCoupon = await Coupon.findByIdAndUpdate(id, mongoData, { new: true, upsert: true });
    } else {
      mongoData._id = 'COUPON-' + Date.now() + '-' + Math.random().toString(36).substr(2, 5);
      mongoCoupon = await Coupon.findOneAndUpdate({ code: mongoData.code }, mongoData, { new: true, upsert: true, setDefaultsOnInsert: true });
    }
    return res.status(200).json({ success: true, message: 'Coupon saved to MongoDB', id: mongoCoupon._id.toString(), source: 'mongodb' });
  } catch (err) {
    console.error('[Zappit Coupon] save-coupon error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/delete-coupon - MongoDB only
router.post('/delete-coupon', async (req, res) => {
  try {
    if (!req.user || req.user.role !== 'admin') {
      return res.status(403).json({ success: false, error: 'Forbidden: Admins only' });
    }
    const { id, code } = req.body;
    if (!id && !code) {
      return res.status(400).json({ success: false, error: 'id or code is required' });
    }
    if (code) {
      await Coupon.deleteOne({ code: code.toUpperCase().trim() });
    } else {
      await Coupon.deleteOne({ _id: id });
    }
    return res.status(200).json({ success: true, message: 'Coupon deleted from MongoDB', source: 'mongodb' });
  } catch (err) {
    console.error('[Zappit Coupon] delete-coupon error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/track/:orderIds (Public tracking — OTP intentionally excluded)
router.get('/track/:orderIds', async (req, res) => {
  try {
    const orderIds = req.params.orderIds.split(',');

    // H4: Cap to 10 IDs — prevents DoS via 500-ID lookup on a public unauthenticated route
    if (orderIds.length > 10) {
      return res.status(400).json({ success: false, error: 'Too many order IDs' });
    }
    
    // Exclude delivery_otp (and other private fields) from the public tracker.
    // Customers receive the OTP via the authenticated /api/orders response and
    // the confirmation email — re-exposing it here lets anyone with the bare URL
    // steal and use the OTP without ever touching the food.
    const orders = await Order.find({ _id: { $in: orderIds } })
                              .select('-user_phone -user_id -delivery_otp');
                              
    res.json({ 
      success: true, 
      orders: orders.map(o => ({ id: o._id, ...o.toObject() })) 
    });
  } catch (err) {
    console.error('Order Tracking Error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
