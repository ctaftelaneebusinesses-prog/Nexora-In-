import { useEffect, useRef } from 'react';
import L from 'leaflet';

const pin = L.divIcon({
  className: '',
  iconSize: [24, 32],
  iconAnchor: [12, 32],
  html: '<svg viewBox="0 0 24 32" width="24" height="32"><path d="M12 0C5.4 0 0 5.4 0 12c0 9 12 20 12 20s12-11 12-20C24 5.4 18.600 0 12 0z" fill="#9c5f36"/><circle cx="12" cy="12" r="5" fill="#fff"/></svg>',
});

const HYDERABAD: [number, number] = [17.385, 78.4867];

export default function MapPicker({ lat, lng, disabled, onPick }: { lat: number | null; lng: number | null; disabled?: boolean; onPick: (lat: number, lng: number) => void }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const marker = useRef<L.Marker | null>(null);
  const handler = useRef(onPick);
  handler.current = disabled ? () => {} : onPick;

  useEffect(() => {
    const m = L.map(el.current!, { scrollWheelZoom: false }).setView(HYDERABAD, 10);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors' }).addTo(m);
    m.on('click', (e: L.LeafletMouseEvent) => handler.current(Number(e.latlng.lat.toFixed(6)), Number(e.latlng.lng.toFixed(6))));
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
      marker.current = null;
    };
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (lat == null || lng == null) {
      marker.current?.remove();
      marker.current = null;
      return;
    }
    if (marker.current) marker.current.setLatLng([lat, lng]);
    else marker.current = L.marker([lat, lng], { icon: pin }).addTo(m);
    m.setView([lat, lng], Math.max(m.getZoom(), 14));
  }, [lat, lng]);

  return <div ref={el} className="h-64 w-full overflow-hidden rounded-lg border border-line" />;
}
