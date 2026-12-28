export function makeSaturationCurve(
  drive: number,
  samples = 1024,
): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(samples);
  const d = Math.max(0, Math.min(1, drive));

  // At zero drive, output a completely clean linear signal with no distortion
  if (d <= 0.005) {
    for (let i = 0; i < samples; i++) {
      curve[i] = (i * 2) / (samples - 1) - 1;
    }
    return curve;
  }

  // Smooth, controlled saturation instead of hard clipping
  const k = 1 + Math.pow(d, 1.8) * 7.5;
  const norm = Math.tanh(k);
  const blend = Math.min(1, d / 0.15);

  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    const shaped = Math.tanh(x * k) / norm;
    curve[i] = x * (1 - blend) + shaped * blend;
  }
  return curve;
}
