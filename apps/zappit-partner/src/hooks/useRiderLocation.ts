import { useEffect, useRef, useState } from 'react';
import * as Location from 'expo-location';
import { ordersApi } from '../api/orders';

const SEND_EVERY_MS = 15000;

// While `active` (rider on duty with an order on the way), share the rider's position
// so the customer sees it on their tracking map. Foreground only: it stops when the app is closed.
export function useRiderLocation(active: boolean) {
  const [status, setStatus] = useState<'off' | 'sharing' | 'denied' | 'error'>('off');
  const lastSent = useRef(0);

  useEffect(() => {
    if (!active) { setStatus('off'); return; }
    let sub: Location.LocationSubscription | null = null;
    let cancelled = false;

    (async () => {
      try {
        const perm = await Location.requestForegroundPermissionsAsync();
        if (cancelled) return;
        if (perm.status !== 'granted') { setStatus('denied'); return; }
        sub = await Location.watchPositionAsync(
          { accuracy: Location.Accuracy.High, timeInterval: SEND_EVERY_MS, distanceInterval: 10 },
          (pos) => {
            const now = Date.now();
            if (now - lastSent.current < SEND_EVERY_MS - 1000) return;
            lastSent.current = now;
            ordersApi.sendRiderLocation(pos.coords.latitude, pos.coords.longitude).catch(() => {});
          },
        );
        if (cancelled) { sub.remove(); return; }
        setStatus('sharing');
      } catch {
        if (!cancelled) setStatus('error');
      }
    })();

    return () => { cancelled = true; sub?.remove(); };
  }, [active]);

  return status;
}
