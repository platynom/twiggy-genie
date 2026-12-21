/**
 * What: Clock-injectable 5-stage deterministic order status simulator.
 * Why: Computes PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED with no cron.
 * Called by: src/domain/order-summary.ts, src/domain/order-queries.ts, unit tests.
 */

export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export interface OrderForSimulator {
  status: string;
  placedAt: Date;
  prepTimeMin: number;
  etaMinutes: number;
  cancelledAt: Date | null;
}

export interface SimulatorConfig {
  acceptedAfterMin?: number;
  preparingAfterMin?: number;
}

/**
 * Pure deterministic order status simulator (no cron/background workers).
 * Computes status from `now - placedAt`:
 *   0 .. acceptedAfterMin-1    -> PLACED
 *   acceptedAfterMin .. prep-1 -> ACCEPTED
 *   preparingAfterMin .. prep  -> PREPARING
 *   prepTimeMin .. eta-1       -> OUT_FOR_DELIVERY
 *   >= etaMinutes              -> DELIVERED
 */
export function computeOrderStatus(
  order: OrderForSimulator,
  now: Date,
  config?: SimulatorConfig,
): {
  status: OrderStatus;
  elapsed_minutes: number;
  minutes_remaining: number;
  timeline: Array<{ stage: OrderStatus; at_minute: number; reached: boolean }>;
} {
  const acceptedAt = config?.acceptedAfterMin ?? Number(process.env.SIM_ACCEPTED_MIN ?? 1);
  const preparingAt = config?.preparingAfterMin ?? Number(process.env.SIM_PREPARING_MIN ?? 3);
  const outAt = Math.max(preparingAt + 1, order.prepTimeMin);
  const deliveredAt = Math.max(outAt + 1, order.etaMinutes);

  const elapsedMs = Math.max(0, now.getTime() - order.placedAt.getTime());
  const elapsedMin = Math.floor(elapsedMs / 60000);

  if (order.status === 'CANCELLED' || order.cancelledAt !== null) {
    return {
      status: 'CANCELLED',
      elapsed_minutes: elapsedMin,
      minutes_remaining: 0,
      timeline: [
        { stage: 'PLACED', at_minute: 0, reached: true },
        { stage: 'CANCELLED', at_minute: order.cancelledAt ? Math.max(0, Math.floor((order.cancelledAt.getTime() - order.placedAt.getTime()) / 60000)) : elapsedMin, reached: true },
      ],
    };
  }

  let status: OrderStatus;
  if (elapsedMin >= deliveredAt) {
    status = 'DELIVERED';
  } else if (elapsedMin >= outAt) {
    status = 'OUT_FOR_DELIVERY';
  } else if (elapsedMin >= preparingAt) {
    status = 'PREPARING';
  } else if (elapsedMin >= acceptedAt) {
    status = 'ACCEPTED';
  } else {
    status = 'PLACED';
  }

  const timeline: Array<{ stage: OrderStatus; at_minute: number; reached: boolean }> = [
    { stage: 'PLACED', at_minute: 0, reached: true },
    { stage: 'ACCEPTED', at_minute: acceptedAt, reached: elapsedMin >= acceptedAt },
    { stage: 'PREPARING', at_minute: preparingAt, reached: elapsedMin >= preparingAt },
    { stage: 'OUT_FOR_DELIVERY', at_minute: outAt, reached: elapsedMin >= outAt },
    { stage: 'DELIVERED', at_minute: deliveredAt, reached: elapsedMin >= deliveredAt },
  ];

  return {
    status,
    elapsed_minutes: elapsedMin,
    minutes_remaining: status === 'DELIVERED' ? 0 : Math.max(0, deliveredAt - elapsedMin),
    timeline,
  };
}
