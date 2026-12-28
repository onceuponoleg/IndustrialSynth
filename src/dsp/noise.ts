export function createWhiteNoiseBuffer(
  ctx: AudioContext,
  durationSec = 2,
): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * durationSec);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);

  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

/**
 * 15-bit LFSR shift register producing metallic, gritty 8-bit noise.
 * Varying playbackRate changes the metallic character without sounding cartoonish.
 */
export function createLfsrNoiseBuffer(
  ctx: AudioContext,
  durationSec = 2,
  holdSamples = 3,
): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * durationSec);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);

  let reg = 0x7fff;
  let current = 1;

  for (let i = 0; i < length; i++) {
    if (i % holdSamples === 0) {
      const bit = ((reg >> 0) ^ (reg >> 1)) & 1;
      reg = (reg >> 1) | (bit << 14);
      current = (reg & 1) === 1 ? 1 : -1;
    }
    data[i] = current;
  }
  return buffer;
}
