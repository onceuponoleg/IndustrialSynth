import type { ScaleId } from "../types";

export const SCALES: Record<ScaleId, readonly number[]> = {
  // Phrygian: signature dark techno mode (tense minor second on the 1st degree)
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  // Locrian: maximally tense and dissonant (tritone instead of fifth)
  locrian: [0, 1, 3, 5, 6, 8, 10],
  // Natural minor: tighter, classic dark groove
  minor: [0, 2, 3, 5, 7, 8, 10],
  // Dorian: colder, slightly more hypnotic color
  dorian: [0, 2, 3, 5, 7, 9, 10],
};

export const SCALE_LIST: readonly { id: ScaleId; label: string }[] = [
  { id: "phrygian", label: "PHRYGIAN" },
  { id: "locrian", label: "LOCRIAN" },
  { id: "minor", label: "MINOR" },
  { id: "dorian", label: "DORIAN" },
];

export function degreeToMidi(
  rootMidi: number,
  scale: ScaleId,
  degree: number,
): number {
  const intervals = SCALES[scale];
  const len = intervals.length;
  const octaveShift = Math.floor(degree / len);
  const idx = ((degree % len) + len) % len;
  return rootMidi + octaveShift * 12 + intervals[idx];
}

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}
