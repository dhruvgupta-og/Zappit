import { Hono } from 'hono';
import { getPrisma } from '../db';
import { getCached, setCached, isRateLimited } from '../cache';
import { createRazorpayOrder, fetchRazorpayPayment, fetchRazorpayQrPayments, verifyRazorpaySignature, verifyWebhookSignature } from '../razorpay';
import { sendExpoPushNotification } from '../push';
import { AuthUser } from '../auth';
import { parseNoteMetadata } from '../orderMeta';

// Cryptographically secure 4-digit delivery PIN (1000-9999)
function generateDeliveryOtp(): string {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return (1000 + (buf[0] % 9000)).toString();
}

// Keep background work (push notifications) alive after the response is sent
function runInBackground(c: any, promise: Promise<any>) {
  const safe = promise.catch((err) => console.warn('[Background task error]:', err?.message || err));
  try {
    c.executionCtx.waitUntil(safe);
  } catch {
    // executionCtx is unavailable outside the Workers runtime; the promise still runs
  }
}

// Statuses that non-admin staff may move an order to, from each status
const VALID_TRANSITIONS: Record<string, string[]> = {
  pending: ['cancelled'],
  confirmed: ['preparing', 'cancelled'],
  preparing: ['preparing', 'ready', 'cancelled'], // preparing -> preparing lets the kitchen set its prep time
  ready: ['out_for_delivery', 'picked_up', 'cancelled'],
  out_for_delivery: ['picked_up', 'delivered', 'cancelled'],
  picked_up: ['delivered', 'cancelled'],
  delivered: [],
  cancelled: [],
};

// Shared by verify-payment, verify-payment-redirect, check-qr-payment and the webhook.
// Idempotent: only orders still awaiting payment are moved to paid, so a replayed
// call or a late webhook can never push an order back to "preparing" or re-notify.
async function finalizePaidOrders(c: any, prisma: any, refId: string, paymentId: string | null) {
  const pendingOrders = await prisma.order.findMany({
    where: { ...orderMatchCondition(refId), paymentStatus: 'pending' },
  });
  if (pendingOrders.length === 0) return { newlyPaid: [] as any[] };

  const ids = pendingOrders.map((o: any) => o.id);
  const result = await prisma.order.updateMany({
    where: { id: { in: ids }, paymentStatus: 'pending' },
    data: {
      paymentStatus: 'paid',
      orderStatus: 'preparing',
      razorpayPaymentId: paymentId,
    },
  });
  if (!result.count) return { newlyPaid: [] as any[] };

  // Record coupon usage once per checkout
  const couponOrder = pendingOrders.find((o: any) => o.couponApplied);
  if (couponOrder) {
    try {
      await prisma.coupon.updateMany({
        where: { code: couponOrder.couponApplied },
        data: { usedCount: { increment: 1 } },
      });
      if (couponOrder.userId && couponOrder.userId !== 'guest_user') {
        const dbUser = await prisma.user.findUnique({ where: { id: couponOrder.userId } });
        if (dbUser) {
          const usedList: string[] = JSON.parse(dbUser.usedCoupons || '[]');
          if (!usedList.includes(couponOrder.couponApplied)) {
            usedList.push(couponOrder.couponApplied);
            await prisma.user.update({
              where: { id: couponOrder.userId },
              data: { usedCoupons: JSON.stringify(usedList) },
            });
          }
        }
      }
    } catch (couponErr) {
      console.warn('[Zappit] Could not record coupon usage:', couponErr);
    }
  }

  // Notify store staff (loud kitchen alert) in the background
  runInBackground(c, (async () => {
    for (const ord of pendingOrders) {
      const storeStaff = await prisma.staff.findMany({ where: { storeId: ord.storeId } });
      const staffIds = storeStaff.map((s: any) => s.id);
      if (staffIds.length === 0) continue;
      const usersWithTokens = await prisma.user.findMany({
        where: { id: { in: staffIds }, expoPushToken: { not: null } },
      });
      const tokens = usersWithTokens.map((u: any) => u.expoPushToken!).filter(Boolean);
      if (tokens.length > 0) {
        await sendExpoPushNotification(
          tokens,
          '🛍️ New Order Received!',
          `A new order of ₹${ord.totalAmount} was placed. Check orders tab!`,
          { orderId: ord.id, channelId: 'order_loud_alert' }
        );
      }
    }
  })());

  return { newlyPaid: pendingOrders };
}

// Auto-cancel abandoned checkouts. Runs from the Cron Trigger (see index.ts),
// not on every read. 15 minutes matches the Razorpay QR expiry, so a slow UPI
// payment is not cancelled while it can still be paid; the webhook revives late payments.
export async function cancelAbandonedOrders(db: D1Database) {
  const prisma = getPrisma(db);
  const cutoff = new Date(Date.now() - 15 * 60 * 1000);
  await prisma.order.updateMany({
    where: {
      paymentStatus: 'pending',
      orderStatus: { not: 'cancelled' },
      createdAt: { lt: cutoff },
    },
    data: { orderStatus: 'cancelled' },
  });
}

type Bindings = {
  DB: D1Database;
  RAZORPAY_KEY_ID: string;
  RAZORPAY_KEY_SECRET: string;
  RAZORPAY_WEBHOOK_SECRET?: string;
};

const orders = new Hono<{ Bindings: Bindings; Variables: { user: AuthUser } }>();

const STATUS_MESSAGES: Record<string, { title: string; body: string }> = {
  preparing:        { title: '⚡ Order Accepted!',   body: 'Your order at Zappit is now being prepared by the store. Hang tight!' },
  ready:            { title: '🍱 Order Ready!',       body: 'Your order is packed and ready for pickup by the delivery partner.' },
  out_for_delivery: { title: '🛵 Out for Delivery!', body: 'Your order has been picked up! Share your OTP with the delivery partner upon arrival.' },
  delivered:        { title: '✅ Order Delivered!',   body: 'Your order has been delivered. Enjoy your meal! Thanks for ordering with Zappit 🎉' },
  cancelled:        { title: '❌ Order Cancelled',     body: 'Unfortunately your order has been cancelled. Please contact support if this was unexpected.' },
};

function orderMatchCondition(refId: string) {
  return {
    OR: [
      { razorpayOrderId: refId },
      { razorpayOrderId: { contains: refId } },
    ],
  };
}

// POST /api/create-order
orders.post('/create-order', async (c) => {
  try {
    const user = c.get('user');

    // Rate limit: max 12 order creations per minute per user/IP
    const clientKey = `order_create_${user?.uid || c.req.header('cf-connecting-ip') || 'anon'}`;
    if (isRateLimited(clientKey, 12, 60000)) {
      return c.json({ success: false, error: 'Too many requests. Please wait a minute before creating a new order.' }, 429);
    }

    const body = await c.req.json();
    const { items, coupon_code, address, college_id, additionalNote, payment_method, block_id, block_name, blockId } = body;

    if (!items || !items.length) {
      return c.json({ success: false, error: 'Items are required' }, 400);
    }
    if (items.length > 50) {
      return c.json({ success: false, error: 'Cart cannot exceed 50 items' }, 400);
    }
    if (address && address.length > 500) {
      return c.json({ success: false, error: 'Address too long (max 500 chars)' }, 400);
    }

    const prisma = getPrisma(c.env.DB);

    // 1. Batch fetch menu items securely
    const itemIds = items.map((i: any) => i.id || i._id).filter(Boolean);
    const dbItems = await prisma.menuItem.findMany({
      where: { id: { in: itemIds } },
      include: { store: true },
    });

    const dbItemMap = new Map();
    dbItems.forEach((it) => dbItemMap.set(it.id, it));

    let subtotal = 0;
    const itemsByStore: Record<string, any[]> = {};

    for (const item of items) {
      const idStr = (item.id || item._id)?.toString();
      const dbItem = dbItemMap.get(idStr);
      if (!dbItem) {
        return c.json({ success: false, error: `Item not found: ${item.name}` }, 400);
      }
      if (dbItem.store && dbItem.store.isOpen === false) {
        return c.json({
          success: false,
          error: `"${dbItem.store.name || 'Store'}" is currently closed and not accepting orders.`,
        }, 400);
      }
      const qty = Number(item.qty);
      if (!Number.isInteger(qty) || qty < 1 || qty > 100) {
        return c.json({ success: false, error: 'Invalid quantity: must be between 1 and 100' }, 400);
      }
      const price = dbItem.price;
      subtotal += price * qty;

      if (!itemsByStore[dbItem.storeId]) itemsByStore[dbItem.storeId] = [];
      itemsByStore[dbItem.storeId].push({
        id: dbItem.id,
        name: dbItem.name,
        price,
        qty,
        storeName: dbItem.store.name || item.storeName || 'Campus Store',
      });
    }

    // One checkout = one store. All orders of a checkout share one razorpayOrderId,
    // which is unique in the schema, so a multi-store cart cannot be stored.
    // The apps already enforce this; the server now does too.
    const cartStoreIds = Object.keys(itemsByStore);
    if (cartStoreIds.length > 1) {
      return c.json({ success: false, error: 'Your cart can only contain items from one store. Please order from each store separately.' }, 400);
    }
    const cartCollegeId = dbItems.find((it) => it.storeId === cartStoreIds[0])?.store?.collegeId || college_id;

    // 2. Apply coupon
    let discount = 0;
    let validCoupon: any = null;
    if (coupon_code) {
      const codeUpper = String(coupon_code).toUpperCase().trim();
      const cp = await prisma.coupon.findUnique({ where: { code: codeUpper } });
      const meetsMinOrder = !cp || !cp.minOrder || subtotal >= cp.minOrder;
      const matchesCollege = !cp || !cp.collegeId || cp.collegeId === 'all' || cp.collegeId === cartCollegeId;
      const underMaxUses = !cp || cp.maxUses == null || cp.usedCount < cp.maxUses;
      if (cp && cp.active && meetsMinOrder && matchesCollege && underMaxUses) {
        if (cp.oncePerUser && user?.uid) {
          const dbUser = await prisma.user.findUnique({ where: { id: user.uid } });
          const used: string[] = JSON.parse(dbUser?.usedCoupons || '[]');
          if (!used.includes(cp.code)) {
            discount = Math.round((subtotal * cp.discountPercent) / 100);
            validCoupon = cp;
          }
        } else {
          discount = Math.round((subtotal * cp.discountPercent) / 100);
          validCoupon = cp;
        }
      }
    }

    // 3. Add Fees
    let totalFees = 0;
    const feesBreakdown: any[] = [];
    const feeConfig = await prisma.config.findUnique({ where: { key: 'fees' } });
    if (feeConfig && feeConfig.value) {
      const parsed = JSON.parse(feeConfig.value);
      const list = parsed.list || [];
      list.forEach((f: any) => {
        const feeAmt = f.type === 'percent'
          ? Math.round((subtotal * Number(f.value)) / 100)
          : Number(f.value);
        totalFees += feeAmt;
        feesBreakdown.push({ name: f.name, type: f.type || 'flat', value: f.value, amount: feeAmt });
      });
    }

    // 3b. Add Block Delivery Fee if block is selected
    const activeBlockId = block_id || blockId;
    if (activeBlockId) {
      const block = await prisma.block.findUnique({ where: { id: activeBlockId } });
      if (block && block.deliveryFee > 0) {
        totalFees += block.deliveryFee;
        feesBreakdown.push({ name: `Block Fee (${block.name.trim()})`, type: 'flat', value: block.deliveryFee, amount: block.deliveryFee });
      }
    } else if (block_name || address) {
      const targetName = (block_name || address || '').split(',')[0].trim().toLowerCase();
      if (targetName) {
        const matchingBlock = await prisma.block.findFirst({
          where: {
            collegeId: college_id || undefined,
            name: { contains: targetName },
          },
        });
        if (matchingBlock && matchingBlock.deliveryFee > 0) {
          totalFees += matchingBlock.deliveryFee;
          feesBreakdown.push({ name: `Block Fee (${matchingBlock.name.trim()})`, type: 'flat', value: matchingBlock.deliveryFee, amount: matchingBlock.deliveryFee });
        }
      }
    }

    const amountToPay = Math.max(1, Math.round(subtotal - discount + totalFees));
    const amountInPaise = amountToPay * 100;

    // 4. Create Razorpay Order
    const receipt = `order_${Date.now()}`;
    const razorpayOrder: any = await createRazorpayOrder(
      c.env.RAZORPAY_KEY_ID,
      c.env.RAZORPAY_KEY_SECRET,
      amountInPaise,
      receipt
    );

    const orderRefId = razorpayOrder.id;

    // 5. Fetch User Profile
    let orderUserName = 'Guest';
    let orderUserPhone = '';
    if (user?.uid) {
      const dbUser = await prisma.user.findUnique({ where: { id: user.uid } });
      if (dbUser) {
        orderUserName = dbUser.name || 'Guest';
        orderUserPhone = dbUser.phone || '';
      }
    }

    // 6. Create Pending Orders in D1
    const orderIds: string[] = [];
    const deliveryOtp = generateDeliveryOtp();

    let remainingDiscount = discount;
    const storeCount = Object.keys(itemsByStore).length;
    let storeIndex = 0;
    let isFirstStore = true;

    for (const [storeId, storeItems] of Object.entries(itemsByStore)) {
      storeIndex++;
      const storeName = storeItems[0].storeName || 'Campus Store';
      const storeSubtotal = storeItems.reduce((s, i) => s + i.price * i.qty, 0);
      const storeTotalFees = isFirstStore ? totalFees : 0;

      let storeDiscount = 0;
      if (validCoupon) {
        if (storeIndex === storeCount) {
          storeDiscount = remainingDiscount;
        } else {
          storeDiscount = Math.round((storeSubtotal * validCoupon.discountPercent) / 100);
          remainingDiscount -= storeDiscount;
        }
      }

      const store = await prisma.store.findUnique({
        where: { id: storeId },
        include: { college: true },
      });

      const actualCollegeId = store?.collegeId || college_id || 'unknown';
      const actualCollegeName = store?.college?.name || '';
      const orderId = `order_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

      await prisma.order.create({
        data: {
          id: orderId,
          userId: user?.uid || 'guest_user',
          userName: orderUserName,
          userPhone: orderUserPhone,
          collegeId: actualCollegeId,
          collegeName: actualCollegeName,
          storeId,
          storeName,
          items: JSON.stringify(storeItems),
          totalAmount: Math.max(0, storeSubtotal + storeTotalFees - storeDiscount),
          discountAmount: storeDiscount,
          couponApplied: validCoupon?.code || null,
          address: address || '',
          deliveryFee: storeTotalFees,
          paymentStatus: 'pending',
          orderStatus: 'pending',
          additionalNote: additionalNote || '',
          deliveryOtp,
          razorpayOrderId: orderRefId,
        },
      });

      orderIds.push(orderId);
      isFirstStore = false;
    }

    return c.json({
      success: true,
      order_id: razorpayOrder.id,
      amount: amountInPaise,
      currency: 'INR',
      key_id: c.env.RAZORPAY_KEY_ID,
      db_order_ids: orderIds,
      fees_breakdown: feesBreakdown,
    });
  } catch (err: any) {
    console.error('Create Order Error:', err);
    return c.json({ success: false, error: err.message || 'Error creating order' }, 500);
  }
});

// Sum of order totals in paise, used to check what Razorpay actually charged
function expectedPaise(orderList: any[]): number {
  return Math.round(orderList.reduce((sum, o) => sum + (o.totalAmount || 0), 0) * 100);
}

// GET /api/check-qr-payment/:qrId
orders.get('/check-qr-payment/:qrId', async (c) => {
  try {
    const user = c.get('user');
    const qrId = c.req.param('qrId');
    if (!qrId) {
      return c.json({ success: false, error: 'qrId is required' }, 400);
    }

    const prisma = getPrisma(c.env.DB);
    const matchedOrders = await prisma.order.findMany({
      where: orderMatchCondition(qrId),
    });

    if (matchedOrders.length === 0) {
      return c.json({ success: false, error: 'No orders found for this QR' }, 404);
    }

    // Only the customer who placed the order (or an admin) can poll it
    if (user.role !== 'admin' && matchedOrders.some((o) => o.userId !== user.uid)) {
      return c.json({ success: false, error: 'Forbidden: Not your order' }, 403);
    }

    // Check if already paid
    const isAlreadyPaid = matchedOrders.some((o) => o.paymentStatus === 'paid');
    if (isAlreadyPaid) {
      return c.json({
        success: true,
        paid: true,
        orderIds: matchedOrders.map((o) => o.id),
        deliveryOtp: matchedOrders[0]?.deliveryOtp,
      });
    }

    // Check payments against this QR Code from Razorpay
    const paymentsData: any = await fetchRazorpayQrPayments(
      c.env.RAZORPAY_KEY_ID,
      c.env.RAZORPAY_KEY_SECRET,
      qrId
    );

    // Only a captured payment for the full order amount counts
    const amountDue = expectedPaise(matchedOrders);
    const successfulPayment = paymentsData?.items?.find(
      (p: any) => p.status === 'captured' && Number(p.amount) === amountDue
    );

    if (successfulPayment) {
      await finalizePaidOrders(c, prisma, qrId, successfulPayment.id);

      return c.json({
        success: true,
        paid: true,
        orderIds: matchedOrders.map((o) => o.id),
        deliveryOtp: matchedOrders[0]?.deliveryOtp,
        paymentId: successfulPayment.id,
      });
    }

    return c.json({ success: true, paid: false });
  } catch (err: any) {
    console.error('Check QR Payment Error:', err);
    return c.json({ success: false, paid: false, error: err.message || 'Error checking payment status' }, 500);
  }
});


// POST /api/verify-payment
orders.post('/verify-payment', async (c) => {
  try {
    const clientIp = c.req.header('cf-connecting-ip') || 'anon';
    if (isRateLimited(`verify_pay_${clientIp}`, 20, 60000)) {
      return c.json({ success: false, error: 'Rate limit exceeded. Please wait a minute.' }, 429);
    }

    const body = await c.req.json();
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = body;

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return c.json({ success: false, verified: false, error: 'Missing required payment fields' }, 400);
    }

    const isValid = await verifyRazorpaySignature(
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      c.env.RAZORPAY_KEY_SECRET
    );

    if (!isValid) {
      return c.json({ success: false, verified: false, error: 'Signature mismatch' }, 400);
    }

    const prisma = getPrisma(c.env.DB);
    const matchedOrders = await prisma.order.findMany({
      where: orderMatchCondition(razorpay_order_id),
    });

    if (matchedOrders.length === 0) {
      return c.json({ success: false, error: 'No orders found for payment' }, 404);
    }

    // Confirm with Razorpay that this payment was captured, for this order, for the full amount
    const payment: any = await fetchRazorpayPayment(
      c.env.RAZORPAY_KEY_ID,
      c.env.RAZORPAY_KEY_SECRET,
      razorpay_payment_id
    );
    if (payment.order_id !== razorpay_order_id || Number(payment.amount) !== expectedPaise(matchedOrders)) {
      console.error('[verify-payment] Amount or order mismatch', razorpay_order_id, razorpay_payment_id);
      return c.json({ success: false, verified: false, error: 'Payment amount mismatch' }, 400);
    }
    if (payment.status !== 'captured') {
      // Authorized but not yet captured: the webhook will confirm it; the app may retry
      return c.json({
        success: false,
        verified: false,
        retryable: true,
        error: 'Payment is still processing. Your money is safe. Please wait a few seconds.',
      }); // 200 so the app's existing "retryable" retry prompt handles it
    }

    await finalizePaidOrders(c, prisma, razorpay_order_id, razorpay_payment_id);

    return c.json({
      success: true,
      verified: true,
      orderIds: matchedOrders.map((o) => o.id),
      deliveryOtp: matchedOrders[0].deliveryOtp,
    });
  } catch (err: any) {
    console.error('Verify Payment Error:', err);
    return c.json({ success: false, error: err.message }, 500);
  }
});

// POST /api/verify-payment-redirect (For Mobile Browser Redirects)
orders.post('/verify-payment-redirect', async (c) => {
  const frontendUrl = 'https://www.zappit.shop';
  try {
    const body: any = await c.req.parseBody();
    const razorpayOrderId = body.razorpay_order_id;
    const razorpayPaymentId = body.razorpay_payment_id;
    const razorpaySignature = body.razorpay_signature;

    if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
      return c.redirect(`${frontendUrl}/payment-callback?error=Missing+payment+fields`);
    }

    const isValid = await verifyRazorpaySignature(
      razorpayOrderId,
      razorpayPaymentId,
      razorpaySignature,
      c.env.RAZORPAY_KEY_SECRET
    );

    if (!isValid) {
      return c.redirect(`${frontendUrl}/payment-callback?error=Signature+mismatch`);
    }

    const prisma = getPrisma(c.env.DB);
    const matchedOrders = await prisma.order.findMany({
      where: { razorpayOrderId },
    });
    if (matchedOrders.length === 0) {
      return c.redirect(`${frontendUrl}/payment-callback?error=Order+not+found`);
    }

    const payment: any = await fetchRazorpayPayment(
      c.env.RAZORPAY_KEY_ID,
      c.env.RAZORPAY_KEY_SECRET,
      razorpayPaymentId
    );
    if (payment.order_id !== razorpayOrderId || Number(payment.amount) !== expectedPaise(matchedOrders)) {
      return c.redirect(`${frontendUrl}/payment-callback?error=Payment+amount+mismatch`);
    }
    if (payment.status !== 'captured') {
      return c.redirect(`${frontendUrl}/payment-callback?error=Payment+still+processing`);
    }

    await finalizePaidOrders(c, prisma, razorpayOrderId, razorpayPaymentId);

    const orderIds = matchedOrders.map((o) => o.id).join(',');
    return c.redirect(`${frontendUrl}/payment-callback?verified=true&transactionId=${razorpayPaymentId}&orderIds=${orderIds}`);
  } catch (err: any) {
    console.error('Razorpay Redirect Verification Error:', err);
    return c.redirect(`${frontendUrl}/payment-callback?error=Verification+failed`);
  }
});

// POST /api/send-order-email
orders.post('/send-order-email', async (c) => {
  return c.json({ success: true, message: 'Order email processed' });
});

// POST /api/send-welcome-email
orders.post('/send-welcome-email', async (c) => {
  return c.json({ success: true, message: 'Welcome email processed' });
});

// POST /api/verify-coupon
orders.post('/verify-coupon', async (c) => {
  try {
    const { code } = await c.req.json();
    if (!code) return c.json({ success: false, error: 'code is required' }, 400);

    const prisma = getPrisma(c.env.DB);
    const cp = await prisma.coupon.findUnique({
      where: { code: code.toUpperCase().trim() },
    });

    if (!cp || !cp.active) {
      return c.json({ success: false, error: 'Coupon not found or inactive' }, 404);
    }

    return c.json({
      success: true,
      coupon: {
        id: cp.id,
        code: cp.code,
        discount_percent: cp.discountPercent,
        discount: cp.discount || cp.discountPercent,
        type: cp.type,
        minOrder: cp.minOrder,
        maxUses: cp.maxUses,
        college_id: cp.collegeId,
        once_per_user: cp.oncePerUser,
        active: cp.active,
      },
    });
  } catch (err: any) {
    return c.json({ success: false, error: err.message }, 500);
  }
});

// GET /api/orders
orders.get('/orders', async (c) => {
  try {
    const user = c.get('user');
    const prisma = getPrisma(c.env.DB);
    // Abandoned checkouts are auto-cancelled by the Cron Trigger (cancelAbandonedOrders),
    // not on every read.

    let where: any = {};

    // Only a real admin role sees all orders; the ?admin=true flag alone grants nothing
    if (user.role === 'admin') {
      // Admins see all orders (optional college filter)
      const colId = c.req.query('college_id');
      if (colId) where.collegeId = colId;
    } else if (user.role === 'store_owner') {
      // Always the store from the verified token; a ?store_id= param cannot widen access
      const storeId = user.staff_store_id;
      if (!storeId || storeId === 'UNASSIGNED_STORE') {
        return c.json({ success: true, orders: [] });
      }
      where.storeId = storeId;
      // Store owners only see orders where payment is done
      where.paymentStatus = { in: ['paid', 'completed'] };
      where.orderStatus = { not: 'cancelled' };
    } else if (user.role === 'delivery') {
      // Always the college from the verified token; a ?college_id= param cannot widen access
      const collegeId = user.staff_college_id;
      if (!collegeId || collegeId === 'UNASSIGNED_COLLEGE') {
        return c.json({ success: true, orders: [] });
      }
      where.collegeId = collegeId;
      // Delivery partners only see orders where payment is done
      where.paymentStatus = { in: ['paid', 'completed'] };
      where.orderStatus = { not: 'cancelled' };
    } else {
      // Customers: only show orders where payment was completed
      where.userId = user.uid;
      where.paymentStatus = { in: ['paid', 'completed'] };
    }

    const orderList = await prisma.order.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    let storeActiveCounts: Record<string, number> = {};
    const cachedCounts = getCached<Record<string, number>>('active_kitchen_counts');
    if (cachedCounts) {
      storeActiveCounts = cachedCounts;
    } else {
      const storeIds = [...new Set(orderList.map((o) => o.storeId))];
      if (storeIds.length > 0) {
        const activeStoreOrders = await prisma.order.findMany({
          where: {
            storeId: { in: storeIds },
            orderStatus: { in: ['confirmed', 'preparing', 'ready'] },
            paymentStatus: { in: ['paid', 'completed'] },
          },
          select: { storeId: true },
        });

        for (const a of activeStoreOrders) {
          storeActiveCounts[a.storeId] = (storeActiveCounts[a.storeId] || 0) + 1;
        }
        setCached('active_kitchen_counts', storeActiveCounts, 12000);
      }
    }

    const formatted = orderList.map((o) => {
      const meta = parseNoteMetadata(o.additionalNote);
      return {
        id: o.id,
        _id: o.id,
        user_id: o.userId,
        user_name: o.userName,
        user_phone: o.userPhone,
        college_id: o.collegeId,
        college_name: o.collegeName,
        store_id: o.storeId,
        store_name: o.storeName,
        items: JSON.parse(o.items || '[]'),
        total_amount: o.totalAmount,
        discount_amount: o.discountAmount,
        coupon_applied: o.couponApplied,
        address: o.address,
        delivery_address: o.address,
        delivery_fee: o.deliveryFee,
        payment_status: o.paymentStatus,
        order_status: o.orderStatus,
        additional_note: meta.note,
        prep_time_mins: meta.prep_time_mins,
        expected_ready_at: meta.expected_ready_at,
        accepted_at: meta.accepted_at,
        ready_at: meta.ready_at,
        picked_up_at: meta.picked_up_at,
        delivered_at: meta.delivered_at,
        picked_up_by: meta.picked_up_by,
        delivered_by: meta.delivered_by,
        store_active_orders: storeActiveCounts[o.storeId] || 0,
        // The PIN is shown only to the customer who placed the order (and admins);
        // the rider must get it from the customer at the door
        delivery_otp: (user.role === 'admin' || user.uid === o.userId) ? o.deliveryOtp : undefined,
        requires_otp: !!o.deliveryOtp,
        razorpay_order_id: o.razorpayOrderId,
        rating: (o as any).rating || null,
        rating_feedback: (o as any).ratingFeedback || null,
        created_at: o.createdAt.toISOString(),
      };
    });

    return c.json({ success: true, orders: formatted });
  } catch (err: any) {
    return c.json({ success: false, error: err.message }, 500);
  }
});

// POST /api/orders/:id/rating
orders.post('/orders/:id/rating', async (c) => {
  try {
    const user = c.get('user');
    const id = c.req.param('id');
    const { rating, feedback } = await c.req.json();

    const ratingNum = Number(rating);
    if (!ratingNum || ratingNum < 1 || ratingNum > 5) {
      return c.json({ success: false, error: 'Rating must be between 1 and 5' }, 400);
    }

    const prisma = getPrisma(c.env.DB);
    const order = await prisma.order.findUnique({ where: { id } });
    if (!order) return c.json({ success: false, error: 'Order not found' }, 404);

    if (order.userId !== user.uid && user.role !== 'admin') {
      return c.json({ success: false, error: 'Forbidden: You can only rate your own orders' }, 403);
    }
    if (order.orderStatus !== 'delivered') {
      return c.json({ success: false, error: 'You can rate an order once it is delivered' }, 400);
    }

    const updated = await prisma.order.update({
      where: { id },
      data: {
        rating: ratingNum,
        ratingFeedback: feedback ? String(feedback).slice(0, 500) : null,
      },
    });

    // Update store average rating
    try {
      const allRatings = await prisma.order.findMany({
        where: {
          storeId: order.storeId,
          rating: { not: null },
        },
        select: { rating: true },
      });

      if (allRatings.length > 0) {
        const avg = allRatings.reduce((sum, r) => sum + (r.rating || 0), 0) / allRatings.length;
        const roundedAvg = Math.round(avg * 10) / 10;
        await prisma.store.update({
          where: { id: order.storeId },
          data: { rating: roundedAvg },
        });
      }
    } catch (storeRatingErr) {
      console.warn('[Zappit] Could not update store avg rating:', storeRatingErr);
    }

    return c.json({ success: true, order: updated });
  } catch (err: any) {
    return c.json({ success: false, error: err.message }, 500);
  }
});

// Riders share their location while they have orders on the way. One Config row per
// rider ("rider_loc_<uid>") holds the latest fix, so no table change is needed.
const RIDER_LOCATION_FRESH_MS = 2 * 60 * 1000;

// POST /api/orders/rider-location  { lat, lng }  (delivery partners only)
orders.post('/orders/rider-location', async (c) => {
  try {
    const user = c.get('user');
    if (user.role !== 'delivery') return c.json({ success: false, error: 'Forbidden' }, 403);
    if (isRateLimited(`rider_loc_${user.uid}`, 20, 60000)) {
      return c.json({ success: false, error: 'Too many updates' }, 429);
    }
    const { lat, lng } = await c.req.json();
    const la = Number(lat);
    const ln = Number(lng);
    if (!Number.isFinite(la) || !Number.isFinite(ln) || Math.abs(la) > 90 || Math.abs(ln) > 180) {
      return c.json({ success: false, error: 'Invalid location' }, 400);
    }
    const prisma = getPrisma(c.env.DB);
    const value = JSON.stringify({ lat: la, lng: ln, at: new Date().toISOString() });
    await prisma.config.upsert({
      where: { key: `rider_loc_${user.uid}` },
      create: { key: `rider_loc_${user.uid}`, value },
      update: { value },
    });
    return c.json({ success: true });
  } catch (err: any) {
    return c.json({ success: false, error: err.message }, 500);
  }
});

// GET /api/orders/:id/rider  Rider name, phone and live location for the customer's order
orders.get('/orders/:id/rider', async (c) => {
  try {
    const user = c.get('user');
    const id = c.req.param('id');
    const prisma = getPrisma(c.env.DB);
    const order = await prisma.order.findUnique({ where: { id } });
    if (!order) return c.json({ success: false, error: 'Order not found' }, 404);
    if (order.userId !== user.uid && user.role !== 'admin') {
      return c.json({ success: false, error: 'Forbidden' }, 403);
    }
    const meta = parseNoteMetadata(order.additionalNote);
    const onTheWay = ['out_for_delivery', 'picked_up'].includes(order.orderStatus);
    if (!meta.picked_up_by || !onTheWay) {
      return c.json({ success: true, rider: null, status: order.orderStatus });
    }
    const [staff, loc] = await Promise.all([
      prisma.staff.findUnique({ where: { id: meta.picked_up_by }, select: { name: true, phone: true } }),
      prisma.config.findUnique({ where: { key: `rider_loc_${meta.picked_up_by}` } }),
    ]);
    let location: { lat: number; lng: number; at: string } | null = null;
    try {
      const v = loc ? JSON.parse(loc.value) : null;
      if (v && Date.now() - new Date(v.at).getTime() < RIDER_LOCATION_FRESH_MS) location = v;
    } catch {}
    return c.json({
      success: true,
      status: order.orderStatus,
      rider: {
        name: staff?.name || 'Your rider',
        phone: staff?.phone || null,
        picked_up_at: meta.picked_up_at,
        location,
      },
    });
  } catch (err: any) {
    return c.json({ success: false, error: err.message }, 500);
  }
});

// POST /api/orders/:id/verify-otp
orders.post('/orders/:id/verify-otp', async (c) => {
  try {
    const user = c.get('user');
    const id = c.req.param('id');
    const { otp } = await c.req.json();

    const isStaff = ['admin', 'delivery', 'store_owner'].includes(user?.role);
    if (!isStaff) return c.json({ success: false, error: 'Forbidden: Staff only' }, 403);

    // Brute-force guard: a 4-digit PIN has only 10,000 values
    if (isRateLimited(`otp_order_${id}`, 5, 15 * 60000) || isRateLimited(`otp_user_${user.uid}`, 20, 15 * 60000)) {
      return c.json({ success: false, error: 'Too many PIN attempts. Please try again later.' }, 429);
    }

    const prisma = getPrisma(c.env.DB);
    const existing = await prisma.order.findUnique({ where: { id } });
    if (!existing) return c.json({ success: false, error: 'Order not found' }, 404);

    // Staff can only deliver orders of their own college (riders) or store (store owners)
    if (user.role === 'delivery' && existing.collegeId !== user.staff_college_id) {
      return c.json({ success: false, error: 'Forbidden: Order not assigned to your college' }, 403);
    }
    if (user.role === 'store_owner' && existing.storeId !== user.staff_store_id) {
      return c.json({ success: false, error: 'Forbidden: Order not from your store' }, 403);
    }

    if (!['out_for_delivery', 'picked_up'].includes(existing.orderStatus)) {
      return c.json({ success: false, error: 'Order is not ready for delivery verification' }, 400);
    }

    if (!existing.deliveryOtp || String(existing.deliveryOtp).trim() !== String(otp ?? '').trim()) {
      return c.json({ success: false, error: 'Invalid PIN. Please ask customer for correct 4-digit PIN.' }, 400);
    }

    // Record when and by whom the delivery was confirmed, for delivery-time and rider metrics
    const meta = parseNoteMetadata(existing.additionalNote);
    meta.delivered_at = new Date().toISOString();
    meta.delivered_by = user.uid;
    if (!meta.picked_up_by && user.role === 'delivery') meta.picked_up_by = user.uid;

    // Conditional update: only one concurrent request can complete the delivery
    const result = await prisma.order.updateMany({
      where: { id, orderStatus: existing.orderStatus },
      data: { orderStatus: 'delivered', additionalNote: JSON.stringify(meta) },
    });
    if (!result.count) {
      return c.json({ success: false, error: 'Order status changed. Please refresh.' }, 409);
    }
    const updated = await prisma.order.findUnique({ where: { id } });

    // Notify customer
    const customer = await prisma.user.findUnique({ where: { id: existing.userId } });
    if (customer?.expoPushToken) {
      runInBackground(c, sendExpoPushNotification(
        customer.expoPushToken,
        '🎉 Order Delivered!',
        'Your order has been delivered successfully. Enjoy your meal!',
        { orderId: id }
      ));
    }

    return c.json({ success: true, order: updated });
  } catch (err: any) {
    return c.json({ success: false, error: err.message }, 500);
  }
});

// PATCH /api/orders/:id/status
orders.patch('/orders/:id/status', async (c) => {
  try {
    const user = c.get('user');
    const id = c.req.param('id');
    const body = await c.req.json();
    const order_status = body.order_status;
    const prep_time_mins = body.prep_time_mins;

    const isStaff = ['admin', 'store_owner', 'delivery'].includes(user.role);
    if (!isStaff) return c.json({ success: false, error: 'Forbidden: Staff only' }, 403);

    const prisma = getPrisma(c.env.DB);
    const existing = await prisma.order.findUnique({ where: { id } });
    if (!existing) return c.json({ success: false, error: 'Order not found' }, 404);

    // BOLA/IDOR protection: Store owners can only update orders for their own store
    if (user.role === 'store_owner' && existing.storeId !== user.staff_store_id) {
      return c.json({ success: false, error: 'Forbidden: You can only update orders for your own store' }, 403);
    }
    // Riders can only update orders for their own college
    if (user.role === 'delivery' && existing.collegeId !== user.staff_college_id) {
      return c.json({ success: false, error: 'Forbidden: Order not to your college' }, 403);
    }

    // Enforce the order state machine (admins may override)
    if (user.role !== 'admin') {
      const allowedNext = VALID_TRANSITIONS[existing.orderStatus] || [];
      if (!allowedNext.includes(order_status)) {
        return c.json({
          success: false,
          error: `Invalid status transition from ${existing.orderStatus} to ${order_status}`,
        }, 400);
      }
      // Unpaid orders can only be cancelled
      if (existing.paymentStatus !== 'paid' && existing.paymentStatus !== 'completed' && order_status !== 'cancelled') {
        return c.json({ success: false, error: 'Order is not paid yet' }, 400);
      }
    } else if (!Object.prototype.hasOwnProperty.call(VALID_TRANSITIONS, order_status)) {
      return c.json({ success: false, error: `Unknown status: ${order_status}` }, 400);
    }

    const meta = parseNoteMetadata(existing.additionalNote);
    const nowIso = new Date().toISOString();

    if (order_status === 'preparing') {
      meta.accepted_at = nowIso;
      if (prep_time_mins) {
        meta.prep_time_mins = Number(prep_time_mins);
        meta.expected_ready_at = new Date(Date.now() + Number(prep_time_mins) * 60000).toISOString();
      }
    } else if (order_status === 'ready') {
      meta.ready_at = nowIso;
    } else if (order_status === 'picked_up' || order_status === 'out_for_delivery') {
      // out_for_delivery -> picked_up keeps the first pickup time and rider
      if (!meta.picked_up_at) meta.picked_up_at = nowIso;
      if (!meta.picked_up_by && user.role === 'delivery') meta.picked_up_by = user.uid;
    } else if (order_status === 'delivered') {
      meta.delivered_at = nowIso;
      meta.delivered_by = user.uid;
    }

    const updatedNote = JSON.stringify(meta);

    // Conditional update: if two staff tap at once, only the first transition wins
    const result = await prisma.order.updateMany({
      where: { id, orderStatus: existing.orderStatus },
      data: {
        orderStatus: order_status,
        additionalNote: updatedNote,
      },
    });
    if (!result.count) {
      return c.json({ success: false, error: 'Order status changed. Please refresh.' }, 409);
    }
    const updated = (await prisma.order.findUnique({ where: { id } }))!;

    // Notify customer
    const customer = await prisma.user.findUnique({ where: { id: existing.userId } });
    const msg = STATUS_MESSAGES[order_status];
    if (customer?.expoPushToken) {
      let notifTitle = msg?.title || 'Order Update';
      let notifBody = msg?.body || `Your order is now ${order_status}`;

      if (order_status === 'preparing' && prep_time_mins) {
        notifTitle = '👨‍🍳 Kitchen Started Cooking!';
        notifBody = `Chef set ${prep_time_mins} mins prep time. Your food is being freshly made!`;
      }
      runInBackground(c, sendExpoPushNotification(customer.expoPushToken, notifTitle, notifBody, { orderId: id }));
    }

    return c.json({
      success: true,
      order: {
        ...updated,
        prep_time_mins: meta.prep_time_mins,
        expected_ready_at: meta.expected_ready_at,
        accepted_at: meta.accepted_at,
        ready_at: meta.ready_at,
        picked_up_at: meta.picked_up_at,
        delivered_at: meta.delivered_at,
        additional_note: meta.note,
      },
    });
  } catch (err: any) {
    return c.json({ success: false, error: err.message }, 500);
  }
});

// GET /api/track/:orderIds (Public tracking - protected from OTP leakage)
orders.get('/track/:orderIds', async (c) => {
  try {
    const clientIp = c.req.header('cf-connecting-ip') || 'anon';
    // Keyed by IP + the orders tracked, so students sharing one campus Wi-Fi IP
    // do not use up each other's limit
    if (isRateLimited(`track_${clientIp}_${c.req.param('orderIds')}`, 60, 60000)) {
      return c.json({ success: false, error: 'Too many requests. Please slow down.' }, 429);
    }

    const orderIds = c.req.param('orderIds').split(',').map((s) => s.trim()).filter(Boolean);
    if (orderIds.length === 0 || orderIds.length > 20) {
      return c.json({ success: false, error: 'Invalid orderIds' }, 400);
    }

    const prisma = getPrisma(c.env.DB);
    const list = await prisma.order.findMany({
      where: { id: { in: orderIds } },
    });

    let storeActiveCounts: Record<string, number> = {};
    const cachedCounts = getCached<Record<string, number>>('active_kitchen_counts');
    if (cachedCounts) {
      storeActiveCounts = cachedCounts;
    } else {
      const storeIds = [...new Set(list.map((o) => o.storeId))];
      if (storeIds.length > 0) {
        const activeStoreOrders = await prisma.order.findMany({
          where: {
            storeId: { in: storeIds },
            orderStatus: { in: ['confirmed', 'preparing', 'ready'] },
            paymentStatus: { in: ['paid', 'completed'] },
          },
          select: { storeId: true },
        });
        for (const a of activeStoreOrders) {
          storeActiveCounts[a.storeId] = (storeActiveCounts[a.storeId] || 0) + 1;
        }
        setCached('active_kitchen_counts', storeActiveCounts, 12000);
      }
    }

    // Check optional auth for OTP exposure
    const user = c.get('user');

    const mapped = list.map((o) => {
      const meta = parseNoteMetadata(o.additionalNote);
      const isOwner = user && user.uid === o.userId;

      return {
        id: o.id,
        _id: o.id,
        storeId: o.storeId,
        storeName: o.storeName,
        status: o.orderStatus,
        order_status: o.orderStatus,
        paymentStatus: o.paymentStatus,
        payment_status: o.paymentStatus,
        totalAmount: o.totalAmount,
        total_amount: o.totalAmount,
        items: JSON.parse(o.items || '[]'),
        address: o.address,
        delivery_address: o.address,
        // Confidential PIN: only the buyer (and admins) may see it; the rider must get it at the door
        delivery_otp: (isOwner || user?.role === 'admin') ? o.deliveryOtp : undefined,
        additional_note: meta.note,
        prep_time_mins: meta.prep_time_mins,
        expected_ready_at: meta.expected_ready_at,
        accepted_at: meta.accepted_at,
        ready_at: meta.ready_at,
        picked_up_at: meta.picked_up_at,
        delivered_at: meta.delivered_at,
        picked_up_by: meta.picked_up_by,
        delivered_by: meta.delivered_by,
        store_active_orders: storeActiveCounts[o.storeId] || 0,
        createdAt: o.createdAt.toISOString(),
        created_at: o.createdAt.toISOString(),
      };
    });

    return c.json({ success: true, orders: mapped });
  } catch (err: any) {
    return c.json({ success: false, error: err.message }, 500);
  }
});

// POST /api/cancel-unpaid or /api/orders/cancel-unpaid
const cancelUnpaidHandler = async (c: any) => {
  try {
    const user = c.get('user');
    const body = await c.req.json().catch(() => ({}));
    const { razorpay_order_id, order_ids } = body;
    const prisma = getPrisma(c.env.DB);
    // Customers can only cancel their own unpaid orders
    const ownerFilter = user.role === 'admin' ? {} : { userId: user.uid };

    if (razorpay_order_id) {
      await prisma.order.updateMany({
        where: {
          ...orderMatchCondition(razorpay_order_id),
          ...ownerFilter,
          paymentStatus: 'pending',
        },
        data: { orderStatus: 'cancelled' },
      });
    }

    if (Array.isArray(order_ids) && order_ids.length > 0) {
      await prisma.order.updateMany({
        where: {
          id: { in: order_ids.slice(0, 20).map(String) },
          ...ownerFilter,
          paymentStatus: 'pending',
        },
        data: { orderStatus: 'cancelled' },
      });
    }

    return c.json({ success: true, message: 'Unpaid orders cancelled' });
  } catch (err: any) {
    return c.json({ success: false, error: err.message }, 500);
  }
};

orders.post('/cancel-unpaid', cancelUnpaidHandler);
orders.post('/orders/cancel-unpaid', cancelUnpaidHandler);

// POST /api/razorpay-webhook (Bulletproof Payment Fail-Safe)
orders.post('/razorpay-webhook', async (c) => {
  try {
    const rawBody = await c.req.text();
    const signature = c.req.header('x-razorpay-signature') || '';
    const secret = c.env.RAZORPAY_WEBHOOK_SECRET || c.env.RAZORPAY_KEY_SECRET;

    // Never process an unsigned webhook
    if (!secret) return c.text('Webhook secret not configured', 500);
    const isValid = await verifyWebhookSignature(rawBody, signature, secret);
    if (!isValid) return c.text('Invalid signature', 400);

    const event = JSON.parse(rawBody);
    const prisma = getPrisma(c.env.DB);

    if (event.event === 'payment.captured' || event.event === 'order.paid' || event.event === 'qr_code.paid') {
      const payment = event.payload.payment?.entity;
      const qrCode = event.payload.qr_code?.entity;
      const razorpayOrderId = payment?.order_id || qrCode?.id;
      const razorpayPaymentId = payment?.id;

      if (razorpayOrderId) {
        const matchedOrders = await prisma.order.findMany({
          where: orderMatchCondition(razorpayOrderId),
        });
        // Only mark paid when Razorpay captured the full order amount
        const paidAmount = Number(payment?.amount ?? qrCode?.payments_amount_received ?? 0);
        if (matchedOrders.length > 0 && paidAmount !== expectedPaise(matchedOrders)) {
          console.error('[Webhook] Amount mismatch for', razorpayOrderId, paidAmount);
          return c.json({ status: 'ignored', reason: 'amount_mismatch' });
        }
        // Idempotent: late or repeated webhooks never move an order backwards
        await finalizePaidOrders(c, prisma, razorpayOrderId, razorpayPaymentId || null);
      }
    } else if (event.event === 'payment.failed') {
      const payment = event.payload.payment?.entity;
      const razorpayOrderId = payment?.order_id;
      if (razorpayOrderId) {
        await prisma.order.updateMany({
          where: {
            ...orderMatchCondition(razorpayOrderId),
            paymentStatus: 'pending',
          },
          data: { orderStatus: 'cancelled' },
        });
      }
    }

    return c.json({ status: 'ok' });
  } catch (err: any) {
    console.error('Webhook error:', err);
    return c.text('Webhook processing failed', 500);
  }
});

export default orders;

