import { useEffect, useRef, useState } from 'react';
import { api } from './api';

const SEND_EVERY_MS = 10_000; // keeps a 10-minute trip to about 60 small requests on the free plan

/**
 * While the delivery partner carries an order, send their phone's location so the customer can follow
 * them on a map. Stops as soon as they have nothing on the way. Keeps the screen awake while sharing,
 * because phones stop reporting location when the screen locks.
 *
 * Returns 'off' | 'starting' | 'on' | 'denied' | 'unsupported' | 'error'.
 */
export function useShareLocation(enabled) {
  const [state, setState] = useState('off');
  const latest = useRef(null);
  const lastSent = useRef(0);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!enabled) {
      setState('off');
      return;
    }
    if (!('geolocation' in navigator)) {
      setState('unsupported');
      return;
    }
    setState('starting');
    let stopped = false;
    let lock = null;

    const send = async (force = false) => {
      const p = latest.current;
      if (!p || stopped) return;
      if (!force && Date.now() - lastSent.current < SEND_EVERY_MS) return;
      lastSent.current = Date.now();
      try {
        const r = await api('/orders/rider-location', { method: 'POST', body: p });
        if (!stopped) setState(r.sharing ? 'on' : 'off');
      } catch {
        if (!stopped) setState('error');
      }
    };

    const watch = navigator.geolocation.watchPosition(
      (pos) => {
        const first = !latest.current;
        latest.current = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: Math.round(pos.coords.accuracy) };
        send(first);
      },
      (err) => {
        if (!stopped) setState(err.code === err.PERMISSION_DENIED ? 'denied' : 'error');
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 30_000 }
    );
    // Standing still produces no new readings, so resend now and then to show the location is still live.
    const beat = setInterval(() => send(), SEND_EVERY_MS);

    const awake = async () => {
      try {
        if (!document.hidden && 'wakeLock' in navigator) lock = await navigator.wakeLock.request('screen');
      } catch {
        /* not allowed (battery saver); sharing still works while the screen is on */
      }
    };
    awake();
    const onVisible = () => {
      if (!document.hidden) {
        awake();
        send(true);
      }
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      stopped = true;
      navigator.geolocation.clearWatch(watch);
      clearInterval(beat);
      document.removeEventListener('visibilitychange', onVisible);
      lock?.release().catch(() => {});
      latest.current = null;
    };
  }, [enabled, retry]);

  return [state, () => setRetry((n) => n + 1)];
}
