import { describe, expect, it } from 'vitest';
import {
  calculateEtaMinutes,
  DEFAULT_CITY_CENTROIDS,
  getStaticCityCentroid,
  haversineKm,
  isRestaurantOpen,
} from '@/domain/eta';
import { computeOrderStatus } from '@/domain/simulator';

describe('ETA math, 6 city centroids & is_open-only open rule', () => {
  it('provides fixed centroids for all 6 real contest cities', () => {
    for (const city of ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune']) {
      const c = getStaticCityCentroid(city);
      expect(c).not.toBeNull();
      expect(typeof c?.lat).toBe('number');
      expect(typeof c?.lng).toBe('number');
    }
    expect(getStaticCityCentroid('  bangalore ')).toEqual(DEFAULT_CITY_CENTROIDS.bengaluru);
    expect(getStaticCityCentroid('Atlantis')).toBeNull();
  });

  it('computes haversine distance and ETA accurately', () => {
    const a = { lat: 12.9716, lng: 77.5946 }; // Bengaluru centroid
    const b = { lat: 12.9719, lng: 77.6412 }; // ~5 km east
    const dist = haversineKm(a, b);
    expect(dist).toBeGreaterThan(4.5);
    expect(dist).toBeLessThan(5.6);

    // At 20 km/h, 5 km = 15 min travel + 5 min handoff + 20 min prep = 40 min
    const eta = calculateEtaMinutes(20, b, a, { speedKmh: 20, handoffBufferMin: 5 });
    expect(eta.eta_minutes).toBeGreaterThanOrEqual(38);
    expect(eta.eta_minutes).toBeLessThanOrEqual(42);
  });

  it('gates open/closed STRICTLY on is_open and ignores open_hours regardless of IST time', () => {
    const openRest = {
      openHours: '10:00-23:00',
      openTimeIst: '10:00',
      closeTimeIst: '23:00',
      isOpen: true,
      isTemporarilyClosed: false,
    };
    // 03:30 IST (22:00 UTC previous day) — outside open_hours, still OPEN because is_open=true!
    const nightStatus = isRestaurantOpen(openRest, new Date('2026-12-20T22:00:00Z'));
    expect(nightStatus.is_open).toBe(true);
    expect(nightStatus.open_hours).toBe('10:00-23:00');
    expect(nightStatus.next_open_time).toBeNull();

    const closedRest = {
      openHours: '10:00-23:00',
      openTimeIst: '10:00',
      closeTimeIst: '23:00',
      isOpen: false,
      isTemporarilyClosed: true,
    };
    // 12:30 IST (07:00 UTC) — inside open_hours, still CLOSED because is_open=false!
    const dayClosed = isRestaurantOpen(closedRest, new Date('2026-12-21T07:00:00Z'));
    expect(dayClosed.is_open).toBe(false);
    expect(dayClosed.open_hours).toBe('10:00-23:00');
    expect(dayClosed.next_open_time).toContain('10:00');
  });

  it('blocks temporarily closed restaurants even if isOpen flag is unset', () => {
    const rest = { openTimeIst: '00:00', closeTimeIst: '23:59', isTemporarilyClosed: true };
    expect(isRestaurantOpen(rest, new Date('2026-12-21T06:30:00Z')).is_open).toBe(false);
  });
});

describe('order status simulator timeline', () => {
  const placedAt = new Date('2026-12-21T12:00:00Z');
  const order = {
    status: 'PLACED',
    placedAt,
    prepTimeMin: 15,
    etaMinutes: 30,
    cancelledAt: null,
  };
  const atMin = (m: number) => new Date(placedAt.getTime() + m * 60000);

  it('transitions deterministically across all 5 stages', () => {
    expect(computeOrderStatus(order, atMin(0)).status).toBe('PLACED');
    expect(computeOrderStatus(order, atMin(1)).status).toBe('ACCEPTED');
    expect(computeOrderStatus(order, atMin(3)).status).toBe('PREPARING');
    expect(computeOrderStatus(order, atMin(14)).status).toBe('PREPARING');
    expect(computeOrderStatus(order, atMin(15)).status).toBe('OUT_FOR_DELIVERY');
    expect(computeOrderStatus(order, atMin(29)).status).toBe('OUT_FOR_DELIVERY');
    expect(computeOrderStatus(order, atMin(30)).status).toBe('DELIVERED');
    expect(computeOrderStatus(order, atMin(45)).minutes_remaining).toBe(0);
  });

  it('returns CANCELLED when cancelledAt is set', () => {
    const cancelled = { ...order, status: 'CANCELLED', cancelledAt: atMin(2) };
    expect(computeOrderStatus(cancelled, atMin(20)).status).toBe('CANCELLED');
  });
});
