export interface Point {
  x: number;
  y: number;
  z: number;
}

// Courier depot next to the airport spawn point.
export const COURIER_DEPOT: Point = { x: -1045.0, y: -2725.0, z: 20.2 };
export const DEPOT_RADIUS = 4;
/** How close, horizontally, the player has to be to a delivery point to count as arrived. */
export const ARRIVE_RADIUS = 8;

export type JobErrorCode = 'not_at_depot' | 'already_working' | 'not_working' | 'not_at_point' | 'too_fast';

// Horizontal only: the z of a point and of a player standing on it can differ by a metre or two.
export function distance2d(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
