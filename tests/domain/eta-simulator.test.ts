import { describe, expect, it } from 'vitest';
import { calculateEtaMinutes, haversineKm, isRestaurantOpen } from '@/domain/eta';
import { computeOrderStatus } from '@/domain/simulator';

describe('ETA math & IST open/closed logic', () => {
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

  it('handles normal daytime IST window', () => {
    const rest = { openTimeIst: '10:00', closeTimeIst: '22:00', isTemporarilyClosed: false };
    // 12:00 IST = 06:30 UTC
    expect(isRestaurantOpen(rest, new Date('2026-12-21T06:30:00Z')).is_open).toBe(true);
    // 23:00 IST = 17:30 UTC
    const closed = isRestaurantOpen(rest, new Date('2026-12-21T17:30:00Z'));
    expect(closed.is_open).toBe(false);
    expect(closed.next_open_time).toContain('10:00');
  });

  it('handles overnight IST window (18:00-02:00)', () => {
    const rest = { openTimeIst: '18:00', closeTimeIst: '02:00', isTemporarilyClosed: false };
    // 01:00 IST = 19:30 UTC previous day -> OPEN
    expect(isRestaurantOpen(rest, new Date('2026-12-20T19:30:00Z')).is_open).toBe(true);
    // 12:00 IST = 06:30 UTC -> CLOSED
    expect(isRestaurantOpen(rest, new Date('2026-12-21T06:30:00Z')).is_open).toBe(false);
  });

  it('always blocks temporarily closed restaurants', () => {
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
