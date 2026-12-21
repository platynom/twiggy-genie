export interface Coords {
  lat: number;
  lng: number;
}

const DEFAULT_CITY_CENTROIDS: Record<string, Coords> = {
  bengaluru: { lat: 12.9716, lng: 77.5946 },
  bangalore: { lat: 12.9716, lng: 77.5946 },
  mumbai: { lat: 19.076, lng: 72.8777 },
  delhi: { lat: 28.6139, lng: 77.209 },
  'new delhi': { lat: 28.6139, lng: 77.209 },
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

function parseMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map((x) => Number(x));
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return h * 60 + m;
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
  next_open_time: string | null;
}

export function isRestaurantOpen(
  restaurant: {
    openTimeIst: string;
    closeTimeIst: string;
    isTemporarilyClosed: boolean;
  },
  now: Date = new Date(),
): OpenStatus {
  if (restaurant.isTemporarilyClosed) {
    return {
      is_open: false,
      next_open_time: `${restaurant.openTimeIst} IST (temporarily closed)`,
    };
  }

  const currentMin = getIstMinutes(now);
  const openMin = parseMinutes(restaurant.openTimeIst);
  const closeMin = parseMinutes(restaurant.closeTimeIst);

  // Full 24h window such as 00:00-23:59
  if (openMin === 0 && closeMin >= 23 * 60 + 59) {
    return { is_open: true, next_open_time: null };
  }

  // Normal daytime window (e.g. 10:00-23:00)
  if (openMin < closeMin) {
    const open = currentMin >= openMin && currentMin < closeMin;
    return {
      is_open: open,
      next_open_time: open ? null : `${restaurant.openTimeIst} IST`,
    };
  }

  // Overnight window (e.g. 18:00-02:00)
  const open = currentMin >= openMin || currentMin < closeMin;
  return {
    is_open: open,
    next_open_time: open ? null : `${restaurant.openTimeIst} IST`,
  };
}
