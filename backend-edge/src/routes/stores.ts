import { Hono } from 'hono';
import { getPrisma } from '../db';
import { getCached, setCached } from '../cache';

const stores = new Hono<{ Bindings: { DB: D1Database } }>();

// Helper to get active kitchen counts cached for 12 seconds
async function getCachedActiveKitchenCounts(prisma: any): Promise<Record<string, number>> {
  const cacheKey = 'active_kitchen_counts';
  const cached = getCached<Record<string, number>>(cacheKey);
  if (cached) return cached;

  const activeKitchenOrders = await prisma.order.findMany({
    where: {
      orderStatus: { in: ['confirmed', 'preparing', 'ready'] },
      paymentStatus: { in: ['paid', 'completed'] },
    },
    select: { storeId: true },
  });

  const activeCountsByStore: Record<string, number> = {};
  for (const ord of activeKitchenOrders) {
    activeCountsByStore[ord.storeId] = (activeCountsByStore[ord.storeId] || 0) + 1;
  }

  setCached(cacheKey, activeCountsByStore, 12000);
  return activeCountsByStore;
}

// Number of customer ratings per store, cached for 60 seconds. Stores start with a
// default rating of 4.0, so the apps show a rating only once real ratings exist.
async function getCachedRatingCounts(prisma: any): Promise<Record<string, number>> {
  const cacheKey = 'store_rating_counts';
  const cached = getCached<Record<string, number>>(cacheKey);
  if (cached) return cached;
  const rated = await prisma.order.findMany({
    where: { rating: { not: null } },
    select: { storeId: true },
  });
  const counts: Record<string, number> = {};
  for (const r of rated) counts[r.storeId] = (counts[r.storeId] || 0) + 1;
  setCached(cacheKey, counts, 60000);
  return counts;
}

// Most-ordered dishes in a college over the last 7 days, cached for 10 minutes
async function getTrendingDishes(prisma: any, collegeId: string): Promise<string[]> {
  const cacheKey = `trending_${collegeId}`;
  const cached = getCached<string[]>(cacheKey);
  if (cached) return cached;
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const where: any = {
    createdAt: { gte: since },
    paymentStatus: { in: ['paid', 'completed'] },
    orderStatus: { notIn: ['cancelled', 'pending'] },
  };
  if (collegeId !== 'all') where.collegeId = collegeId;
  const recent = await prisma.order.findMany({ where, select: { items: true } });
  const counts: Record<string, { name: string; qty: number }> = {};
  for (const o of recent) {
    try {
      for (const it of JSON.parse(o.items || '[]')) {
        const name = String(it.name || '').trim();
        if (!name) continue;
        const k = name.toLowerCase();
        if (!counts[k]) counts[k] = { name, qty: 0 };
        counts[k].qty += Number(it.qty) || 1;
      }
    } catch {}
  }
  const top = Object.values(counts).sort((a, b) => b.qty - a.qty).slice(0, 6).map((x) => x.name);
  setCached(cacheKey, top, 10 * 60 * 1000);
  return top;
}

// GET /api/stores/search?q=&college_id=  Dishes and stores matching the text, plus trending dishes
stores.get('/search', async (c) => {
  try {
    const q = (c.req.query('q') || '').trim().slice(0, 60);
    const collegeId = c.req.query('college_id') || 'all';
    const prisma = getPrisma(c.env.DB);
    const trending = await getTrendingDishes(prisma, collegeId);
    if (q.length < 2) return c.json({ success: true, query: q, dishes: [], stores: [], trending });

    const storeWhere: any = collegeId !== 'all' ? { collegeId } : {};
    const [items, storeHits] = await Promise.all([
      prisma.menuItem.findMany({
        where: { name: { contains: q }, store: storeWhere },
        include: { store: { select: { id: true, name: true, isOpen: true, deliveryTimeMins: true } } },
        take: 40,
      }),
      prisma.store.findMany({
        where: { ...storeWhere, name: { contains: q } },
        select: { id: true, name: true, image: true, isOpen: true, deliveryTimeMins: true },
        take: 10,
      }),
    ]);

    const ql = q.toLowerCase();
    const dishes = items
      .map((m: any) => ({
        id: m.id,
        name: m.name,
        price: m.price,
        isVeg: m.isVeg,
        image: m.image,
        is_available: m.isAvailable,
        store_id: m.storeId,
        store_name: m.store?.name,
        store_open: m.store?.isOpen,
        delivery_time_mins: m.store?.deliveryTimeMins,
      }))
      // Open stores and available dishes first, then names that start with the text
      .sort((a: any, b: any) =>
        Number(b.store_open && b.is_available) - Number(a.store_open && a.is_available) ||
        Number(b.name.toLowerCase().startsWith(ql)) - Number(a.name.toLowerCase().startsWith(ql)) ||
        a.price - b.price)
      .slice(0, 25);

    return c.json({
      success: true,
      query: q,
      dishes,
      stores: storeHits.map((s: any) => ({ id: s.id, name: s.name, image: s.image, is_open: s.isOpen, delivery_time_mins: s.deliveryTimeMins })),
      trending,
    });
  } catch (err: any) {
    return c.json({ success: false, error: err.message }, 500);
  }
});

// GET /api/stores
stores.get('/', async (c) => {
  try {
    const collegeId = c.req.query('college_id') || 'all';
    const cacheKey = `stores_${collegeId}`;

    // 1. Fast in-memory hit
    const memoryHit = getCached<any>(cacheKey);
    if (memoryHit) {
      c.header('Cache-Control', 'public, max-age=5, s-maxage=10, stale-while-revalidate=30');
      c.header('X-Cache', 'HIT-MEMORY');
      return c.json({ success: true, stores: memoryHit });
    }

    const prisma = getPrisma(c.env.DB);
    const where: any = {};
    if (collegeId && collegeId !== 'all') {
      where.collegeId = collegeId;
    }

    const [allStores, activeCountsByStore, ratingCounts] = await Promise.all([
      prisma.store.findMany({
        where,
        include: {
          menuItems: {
            select: { name: true },
          },
        },
      }),
      getCachedActiveKitchenCounts(prisma),
      getCachedRatingCounts(prisma),
    ]);

    const storesWithSearchInfo = allStores.map((s) => ({
      id: s.id,
      _id: s.id,
      name: s.name,
      description: s.description,
      image: s.image,
      rating: s.rating,
      rating_count: ratingCounts[s.id] || 0,
      delivery_time_mins: s.deliveryTimeMins,
      is_open: s.isOpen,
      tags: JSON.parse(s.tags || '[]'),
      college_id: s.collegeId,
      active_orders_count: activeCountsByStore[s.id] || 0,
      menuItemsForSearch: s.menuItems.map((m) => m.name.toLowerCase()),
    }));

    // Save to memory cache for 8 seconds
    setCached(cacheKey, storesWithSearchInfo, 8000);

    c.header('Cache-Control', 'public, max-age=5, s-maxage=10, stale-while-revalidate=30');
    c.header('X-Cache', 'MISS');
    return c.json({ success: true, stores: storesWithSearchInfo });
  } catch (err: any) {
    return c.json({ success: false, error: err.message }, 500);
  }
});

// GET /api/stores/colleges/all
stores.get('/colleges/all', async (c) => {
  try {
    const cacheKey = 'colleges_all';
    const cached = getCached<any>(cacheKey);
    if (cached) {
      c.header('Cache-Control', 'public, max-age=30, s-maxage=60, stale-while-revalidate=120');
      c.header('X-Cache', 'HIT-MEMORY');
      return c.json({ success: true, colleges: cached });
    }

    const prisma = getPrisma(c.env.DB);
    const colleges = await prisma.college.findMany({
      where: { isActive: true },
      include: { blocks: true },
    });

    const collegesData = colleges.map((col) => ({
      id: col.id,
      _id: col.id,
      name: col.name,
      city: col.city,
      isActive: col.isActive,
      blocks: col.blocks.map((b) => ({
        id: b.id,
        name: b.name,
        deliveryFee: b.deliveryFee,
      })),
    }));

    setCached(cacheKey, collegesData, 60000);

    c.header('Cache-Control', 'public, max-age=30, s-maxage=60, stale-while-revalidate=120');
    c.header('X-Cache', 'MISS');
    return c.json({ success: true, colleges: collegesData });
  } catch (err: any) {
    return c.json({ success: false, error: err.message }, 500);
  }
});

// GET /api/stores/banners/active
stores.get('/banners/active', async (c) => {
  try {
    const collegeId = c.req.query('college_id') || 'all';
    const cacheKey = `banners_${collegeId}`;
    const cached = getCached<any>(cacheKey);
    if (cached) {
      c.header('Cache-Control', 'public, max-age=15, s-maxage=30, stale-while-revalidate=60');
      c.header('X-Cache', 'HIT-MEMORY');
      return c.json({ success: true, banners: cached });
    }

    const prisma = getPrisma(c.env.DB);
    const where: any = { active: true };
    if (collegeId && collegeId !== 'all') {
      where.OR = [{ collegeId: 'all' }, { collegeId }];
    }

    const banners = await prisma.banner.findMany({ where });

    const bannersData = banners.map((b) => ({
      id: b.id,
      _id: b.id,
      imageUrl: b.imageUrl,
      coupon_code: b.couponCode,
      collegeId: b.collegeId,
      active: b.active,
    }));

    setCached(cacheKey, bannersData, 30000);

    c.header('Cache-Control', 'public, max-age=15, s-maxage=30, stale-while-revalidate=60');
    c.header('X-Cache', 'MISS');
    return c.json({ success: true, banners: bannersData });
  } catch (err: any) {
    return c.json({ success: false, error: err.message }, 500);
  }
});

// GET /api/stores/:id
stores.get('/:id', async (c) => {
  try {
    const id = c.req.param('id');
    const cacheKey = `store_detail_${id}`;
    const cached = getCached<any>(cacheKey);
    if (cached) {
      c.header('Cache-Control', 'public, max-age=5, s-maxage=10, stale-while-revalidate=20');
      c.header('X-Cache', 'HIT-MEMORY');
      return c.json({ success: true, ...cached });
    }

    const prisma = getPrisma(c.env.DB);

    const store = await prisma.store.findUnique({
      where: { id },
      include: {
        menuItems: true,
      },
    });

    if (!store) {
      return c.json({ success: false, message: 'Store not found' }, 404);
    }

    const [activeCountsByStore, ratingCounts] = await Promise.all([
      getCachedActiveKitchenCounts(prisma),
      getCachedRatingCounts(prisma),
    ]);
    const activeOrdersCount = activeCountsByStore[store.id] || 0;

    const responseData = {
      store: {
        id: store.id,
        _id: store.id,
        name: store.name,
        description: store.description,
        image: store.image,
        rating: store.rating,
        rating_count: ratingCounts[store.id] || 0,
        delivery_time_mins: store.deliveryTimeMins,
        is_open: store.isOpen,
        active_orders_count: activeOrdersCount,
        tags: JSON.parse(store.tags || '[]'),
        college_id: store.collegeId,
      },
      menu: store.menuItems.map((m) => ({
        id: m.id,
        _id: m.id,
        store_id: m.storeId,
        name: m.name,
        price: m.price,
        desc: m.desc,
        category: m.category,
        isVeg: m.isVeg,
        image: m.image,
        is_available: m.isAvailable,
      })),
    };

    setCached(cacheKey, responseData, 8000);

    c.header('Cache-Control', 'public, max-age=5, s-maxage=10, stale-while-revalidate=20');
    c.header('X-Cache', 'MISS');
    return c.json({ success: true, ...responseData });
  } catch (err: any) {
    return c.json({ success: false, error: err.message }, 500);
  }
});

export default stores;
