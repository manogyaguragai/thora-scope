export const clamp = (x: number, lo = 0, hi = 1): number => Math.min(hi, Math.max(lo, x));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
/** Smoothstep on 0…1. */
export const ease = (t: number): number => {
  const c = clamp(t);
  return c * c * (3 - 2 * c);
};
/** Frame-rate independent blend factor: 1 − e^(−rate·dt). */
export const blend = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);
