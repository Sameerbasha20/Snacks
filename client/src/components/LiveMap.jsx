import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

// OpenStreetMap's own free tiles (no key, no bill). CSS greys them down so the pins stand out.
const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

const startPin = (label) => L.divIcon({ className: '', html: '<span class="map-pin map-pin-light">' + (label === 'Kitchen' ? 'Kitchen' : 'Pickup') + '</span>', iconSize: null, iconAnchor: [0, 0] });
const RECEPTION = L.divIcon({ className: '', html: '<span class="map-pin map-pin-dark">Reception</span>', iconSize: null, iconAnchor: [0, 0] });
const RIDER = L.divIcon({ className: 'rider-icon', html: '<span class="rider-dot"><span></span></span>', iconSize: [28, 28], iconAnchor: [14, 14] });

/**
 * Swiggy-style live map: the kitchen (or where the partner picked the food up), a solid line for the way covered so far,
 * their moving dot, and (if set) the reception pin with a dotted line for the way still to go.
 * Keeps everything in view as the partner moves, until the customer pans or zooms.
 * `rider` is { lat, lng, accuracy } or null while their phone hasn't reported yet.
 */
export default function LiveMap({ pickup, reception, rider, className = '' }) {
  const box = useRef(null);
  const map = useRef(null);
  const layers = useRef({});
  const follow = useRef(true);
  const fitting = useRef(false);

  useEffect(() => {
    const m = L.map(box.current, { zoomControl: false, scrollWheelZoom: false });
    L.tileLayer(TILES, { attribution: ATTRIBUTION, maxZoom: 19 }).addTo(m);
    L.control.zoom({ position: 'bottomright' }).addTo(m);
    // Once the customer looks around themselves, stop moving the map under their finger.
    m.on('dragstart', () => (follow.current = false));
    m.on('zoomstart', () => {
      if (!fitting.current) follow.current = false;
    });
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
      layers.current = {};
    };
  }, []);

  useEffect(() => {
    const m = map.current;
    const l = layers.current;

    if (pickup) {
      const at = [pickup.lat, pickup.lng];
      if (l.pickup && l.pickupLabel === pickup.label) l.pickup.setLatLng(at);
      else {
        l.pickup?.remove();
        l.pickup = L.marker(at, { icon: startPin(pickup.label), keyboard: false }).addTo(m);
        l.pickupLabel = pickup.label;
      }
    } else {
      l.pickup?.remove();
      l.pickup = null;
    }

    if (reception) {
      const at = [reception.lat, reception.lng];
      if (l.reception) l.reception.setLatLng(at);
      else l.reception = L.marker(at, { icon: RECEPTION, keyboard: false }).addTo(m);
    } else {
      l.reception?.remove();
      l.reception = null;
    }

    if (rider) {
      const at = [rider.lat, rider.lng];
      if (l.rider) l.rider.setLatLng(at);
      else l.rider = L.marker(at, { icon: RIDER, keyboard: false, zIndexOffset: 1000 }).addTo(m);
      const r = Math.min(rider.accuracy || 0, 300);
      if (r > 25) {
        if (l.halo) l.halo.setLatLng(at).setRadius(r);
        else l.halo = L.circle(at, { radius: r, color: '#e8772e', weight: 1, opacity: 0.4, fillOpacity: 0.08, interactive: false }).addTo(m);
      } else {
        l.halo?.remove();
        l.halo = null;
      }
    } else {
      [l.rider, l.halo].forEach((x) => x?.remove());
      l.rider = l.halo = null;
    }

    // The way covered so far: pickup -> partner.
    if (rider && pickup) {
      const line = [
        [pickup.lat, pickup.lng],
        [rider.lat, rider.lng],
      ];
      if (l.done) l.done.setLatLngs(line);
      else l.done = L.polyline(line, { color: '#e8772e', weight: 4, opacity: 0.85, lineCap: 'round', interactive: false }).addTo(m);
    } else {
      l.done?.remove();
      l.done = null;
    }

    // The way still to go: partner -> reception.
    if (rider && reception) {
      const line = [
        [rider.lat, rider.lng],
        [reception.lat, reception.lng],
      ];
      if (l.route) l.route.setLatLngs(line);
      else l.route = L.polyline(line, { color: '#1c1a17', weight: 3, opacity: 0.55, dashArray: '2 9', lineCap: 'round', interactive: false }).addTo(m);
    } else {
      l.route?.remove();
      l.route = null;
    }

    const pts = [pickup, rider, reception].filter(Boolean).map((p) => [p.lat, p.lng]);
    if (!pts.length || !follow.current) return;
    fitting.current = true;
    const animate = !!l.fittedOnce;
    if (pts.length === 1) m.setView(pts[0], 17, { animate });
    else m.fitBounds(pts, { padding: [56, 56], maxZoom: 18, animate });
    l.fittedOnce = true;
    setTimeout(() => (fitting.current = false), 400);
  }, [rider?.lat, rider?.lng, rider?.accuracy, pickup?.lat, pickup?.lng, pickup?.label, reception?.lat, reception?.lng]);

  return <div ref={box} className={`live-map ${className}`} role="img" aria-label="Map showing your delivery partner on the way to reception" />;
}
