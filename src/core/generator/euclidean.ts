export function euclidean(
  steps: number,
  pulses: number,
  rotation = 0,
): boolean[] {
  const clampedPulses = Math.max(0, Math.min(steps, Math.round(pulses)));
  const pattern = new Array<boolean>(steps).fill(false);
  if (clampedPulses === 0) return pattern;

  for (let i = 0; i < steps; i++) {
    const curr = Math.floor((i * clampedPulses) / steps);
    const prev = Math.floor(((i - 1) * clampedPulses) / steps);
    if (i === 0 || curr !== prev) {
      const idx = (i + rotation + steps * 4) % steps;
      pattern[idx] = true;
    }
  }
  return pattern;
}
