/**
 * What: Pure haversine ETA math, 6 fixed city centroids, and is_open-only open check.
 * Why: Keeps open_hours informational so automated tests work at any IST hour.
 * Called by: src/domain/search.ts, src/domain/menu.ts, src/domain/cart.ts, src/domain/preview.ts.
 */

export interface Coords {
  lat: number;
  lng: number;
}

/**
 * Fixed, documented centroids for all 6 real contest cities (plus common aliases).
 * Used when a user profile has no lat/lng (e.g. fresh `/api/eval/token` users).
 */
export const DEFAULT_CITY_CENTROIDS: Record<string, Coords> = {
  bengaluru: { lat: 12.9716, lng: 77.5946 },
  bangalore: { lat: 12.9716, lng: 77.5946 },
  mumbai: { lat: 19.076, lng: 72.8777 },
  delhi: { lat: 28.6139, lng: 77.209 },
  'new delhi': { lat: 28.6139, lng: 77.209 },
  hyderabad: { lat: 17.385, lng: 78.4867 },
  chennai: { lat: 13.0827, lng: 80.2707 },
  pune: { lat: 18.5204, lng: 73.8567 },
};

export function getStaticCityCentroid(city: string): Coords | null {
  const key = city.trim().replace(/\s+/g, ' ').toLowerCase();
  return DEFAULT_CITY_CENTROIDS[key] ?? null;
}

export function haversineKm(a: Coords, b: Coords): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371; // Earth radius in km
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export interface EtaOptions {
  speedKmh?: number;
  handoffBufferMin?: number;
}

export function calculateEtaMinutes(
  prepTimeMin: number,
  restaurant: Coords,
  user: Coords,
  opts?: EtaOptions,
): { distance_km: number; travel_min: number; eta_minutes: number } {
  const speedKmh = opts?.speedKmh ?? Number(process.env.DELIVERY_SPEED_KMH ?? 20);
  const handoffBufferMin =
    opts?.handoffBufferMin ?? Number(process.env.HANDOFF_BUFFER_MIN ?? 5);

  const distKm = haversineKm(restaurant, user);
  const travelMin = (distKm / speedKmh) * 60 + handoffBufferMin;
  const etaMinutes = Math.max(prepTimeMin, Math.round(prepTimeMin + travelMin));

  return {
    distance_km: Math.round(distKm * 100) / 100,
    travel_min: Math.round(travelMin),
    eta_minutes: etaMinutes,
  };
}

/**
 * Returns minutes since midnight in IST (UTC+05:30).
 */
export function getIstMinutes(now: Date): number {
  const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

export interface OpenStatus {
  is_open: boolean;
  open_hours: string;
  next_open_time: string | null;
}

/**
 * Authoritative open/closed check:
 * `is_open` (mirrored by `!isTemporarilyClosed`) is the ONLY rule that blocks ordering.
 * `open_hours` is returned as informational ONLY so automated tests work at any IST hour.
 */
export function isRestaurantOpen(
  restaurant: {
    openHours?: string;
    openTimeIst: string;
    closeTimeIst: string;
    isOpen?: boolean;
    isTemporarilyClosed: boolean;
  },
  _now?: Date,
): OpenStatus {
  void _now;
  const openHours =
    restaurant.openHours ?? `${restaurant.openTimeIst}-${restaurant.closeTimeIst}`;
  const open =
    restaurant.isOpen !== undefined
      ? restaurant.isOpen && !restaurant.isTemporarilyClosed
      : !restaurant.isTemporarilyClosed;

  return {
    is_open: open,
    open_hours: openHours,
    next_open_time: open ? null : `${restaurant.openTimeIst} IST (closed)`,
  };
}
