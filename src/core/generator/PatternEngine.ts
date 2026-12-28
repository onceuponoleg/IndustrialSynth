import type {
  DrumVoiceId,
  GrooveModeId,
  LayerModeId,
  MacroState,
  NoteEvent,
  PatternState,
  ScaleId,
} from "../types";
import { formatSeed, randomSeed, SeededRng } from "../theory/prng";
import { degreeToMidi } from "../theory/scales";

export const GROOVE_MODE_LIST: readonly { id: GrooveModeId; label: string }[] =
  [
    { id: "stahl", label: "STAHL / NDH" },
    { id: "stamp", label: "RIFF / STAMP" },
    { id: "cyber", label: "CYBER 8-BIT" },
    { id: "heavy", label: "HEAVY / HALF" },
  ];

export const LAYER_MODE_LIST: readonly { id: LayerModeId; label: string }[] = [
  { id: "off", label: "S2: OFF" },
  { id: "stab", label: "S2: STAB" },
  { id: "octave", label: "S2: OCTAVE" },
  { id: "pad", label: "S2: PAD" },
];

export interface DrumTrigger {
  voice: DrumVoiceId;
  velocity: number;
  accent: boolean;
}

interface DrumCell {
  active: boolean;
  minIntensity: number;
  velocity: number;
  accent: boolean;
}

interface RiffCell {
  active: boolean;
  minIntensity: number;
  offset: number;
  octave: number;
  velocity: number;
  accent: boolean;
  slide: boolean;
  lengthSteps: number;
}

type DrumPatternMap = Record<DrumVoiceId, DrumCell[]>;

const MINOR_PROGRESSIONS: readonly (readonly [
  number,
  number,
  number,
  number,
])[] = [
  [0, 0, 5, 4],
  [0, 0, 2, 5],
  [0, 5, 3, 4],
  [0, 0, 6, 5],
  [0, 3, 5, 4],
  [0, 0, 0, 5],
];

const PHRYGIAN_PROGRESSIONS: readonly (readonly [
  number,
  number,
  number,
  number,
])[] = [
  [0, 0, 1, 0],
  [0, 0, 5, 1],
  [0, 1, 0, 5],
  [0, 0, 1, 4],
  [0, 5, 1, 0],
  [0, 1, 5, 4],
];

interface StampTemplate {
  core: readonly number[];
  push: readonly number[];
  accents: readonly number[];
}

const STAMP_TEMPLATES: readonly StampTemplate[] = [
  { core: [0, 3, 6, 8, 11], push: [2, 10, 14], accents: [0, 6, 11] },
  { core: [0, 2, 6, 8, 10], push: [3, 14, 15], accents: [0, 6, 10] },
  { core: [0, 3, 6, 10, 12], push: [2, 8, 14], accents: [0, 6, 12] },
  { core: [0, 2, 3, 8, 10], push: [6, 11, 14], accents: [0, 3, 10] },
  { core: [0, 3, 8, 10, 14], push: [2, 6, 12], accents: [0, 8, 14] },
  { core: [0, 2, 6, 11, 14], push: [4, 8, 10], accents: [0, 6, 14] },
];

const MODE_HASH: Record<GrooveModeId, number> = {
  stahl: 0x1111,
  stamp: 0x2222,
  cyber: 0x3333,
  heavy: 0x4444,
};

export class PatternEngine {
  private seed: number;
  private mode: GrooveModeId = "stahl";
  private layerMode: LayerModeId = "stab";
  private scale: ScaleId = "minor";
  private rootMidi = 38;
  private drumMutation = 0;
  private synthMutation = 0;
  private leadMutation = 0;

  private barRoots: readonly [number, number, number, number] = [0, 0, 5, 4];
  private dropKickOnBar4 = true;
  private turnaroundDegree = 4;

  private macros: MacroState = {
    intensity: 0.55,
    variation: 0.5,
    fills: 0.5,
  };

  private drums: DrumPatternMap;
  private riff: RiffCell[];
  private stabMask: { step: number; minIntensity: number; accent: boolean }[] =
    [];

  constructor(initialSeed = randomSeed()) {
    this.seed = initialSeed;
    this.drums = this.createEmptyDrums();
    this.riff = [];
    this.rebuildAll();
  }

  getSeed(): number {
    return this.seed;
  }

  getSeedLabel(): string {
    return formatSeed(this.seed);
  }

  getMode(): GrooveModeId {
    return this.mode;
  }

  setMode(mode: GrooveModeId): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.drumMutation = 0;
    this.synthMutation = 0;
    this.leadMutation = 0;
    this.rebuildAll();
  }

  getLayerMode(): LayerModeId {
    return this.layerMode;
  }

  setLayerMode(layerMode: LayerModeId): void {
    this.layerMode = layerMode;
  }

  getScale(): ScaleId {
    return this.scale;
  }

  setScale(scale: ScaleId): void {
    this.scale = scale;
    this.barRoots = this.pickProgression();
  }

  getMacros(): MacroState {
    return { ...this.macros };
  }

  setMacro<K extends keyof MacroState>(key: K, value: number): void {
    this.macros[key] = Math.min(1, Math.max(0, value));
  }

  getState(): PatternState {
    return {
      seed: this.seed,
      mode: this.mode,
      layerMode: this.layerMode,
      scale: this.scale,
      drumMutation: this.drumMutation,
      synthMutation: this.synthMutation,
      leadMutation: this.leadMutation,
      macros: { ...this.macros },
    };
  }

  setState(state: PatternState): void {
    this.seed = state.seed >>> 0;
    this.mode = state.mode;
    this.layerMode = state.layerMode;
    this.scale = state.scale;
    this.drumMutation = Math.max(0, Math.floor(state.drumMutation));
    this.synthMutation = Math.max(0, Math.floor(state.synthMutation));
    this.leadMutation = Math.max(0, Math.floor(state.leadMutation));
    this.macros = {
      intensity: Math.min(1, Math.max(0, state.macros.intensity)),
      variation: Math.min(1, Math.max(0, state.macros.variation)),
      fills: Math.min(1, Math.max(0, state.macros.fills)),
    };

    this.initSeedMeta();
    this.barRoots = this.pickProgression();
    this.drums = this.buildDrums();
    this.riff = this.buildRiff();
    this.stabMask = this.buildStabMask();
  }

  regenerate(nextSeed = randomSeed()): string {
    this.seed = nextSeed;
    this.drumMutation = 0;
    this.synthMutation = 0;
    this.leadMutation = 0;
    this.rebuildAll();
    return this.getSeedLabel();
  }

  mutateDrums(): void {
    this.drumMutation += 1;
    this.dropKickOnBar4 = ((this.seed + this.drumMutation) & 1) === 0;
    this.drums = this.buildDrums();
  }

  mutateSynth(): void {
    this.synthMutation += 1;
    this.barRoots = this.pickProgression();
    this.riff = this.buildRiff();
    // In RIFF / STAMP mode the kick follows the riff — rebuild drums in unison
    if (this.mode === "stamp") {
      this.drums = this.buildDrums();
      this.stabMask = this.buildStabMask();
    }
  }

  mutateLead(): void {
    this.leadMutation += 1;
    this.stabMask = this.buildStabMask();
  }

  getDrumTriggers(step: number, bar: number): DrumTrigger[] {
    const out: DrumTrigger[] = [];
    const { intensity, fills } = this.macros;
    const phraseBar = bar % 4;
    const isAnswerBar = phraseBar === 1;
    const isTurnaroundBar = phraseBar === 3;

    for (const voice of ["kick", "snare", "hat", "perc"] as const) {
      const cell = this.drums[voice][step];
      let fire = cell.active && intensity >= cell.minIntensity;
      let velocity = cell.velocity;
      let accent = cell.accent;

      if (isAnswerBar && fills >= 0.55) {
        if (voice === "perc" && step === 15) {
          fire = true;
          velocity = 0.82;
          accent = true;
        } else if (voice === "snare" && step === 15 && fills >= 0.78) {
          fire = true;
          velocity = 0.62;
        }
      }

      if (isTurnaroundBar && fills >= 0.12 && step >= 12) {
        if (voice === "kick") {
          if (this.dropKickOnBar4 && step >= 12) {
            fire = false;
          } else if (!this.dropKickOnBar4 && (step === 12 || step === 14)) {
            fire = true;
            velocity = 0.92;
          }
        } else if (voice === "snare") {
          if (fills >= 0.6 && (step === 12 || step === 14 || step === 15)) {
            fire = true;
            velocity = step === 15 ? 1.0 : step === 14 ? 0.78 : 0.88;
            accent = step === 15;
          } else if (fills >= 0.25 && step === 14) {
            fire = true;
            velocity = 0.75;
          }
        } else if (voice === "perc") {
          if (fills >= 0.35 && (step === 13 || step === 15)) {
            fire = true;
            velocity = 0.88;
            accent = step === 15;
          }
        } else if (voice === "hat" && fills >= 0.7 && step >= 12) {
          fire = true;
          velocity = 0.6 + (step - 12) * 0.1;
          accent = step === 15;
        }
      }

      if (!fire) continue;

      if (voice === "hat" || voice === "perc") {
        velocity = Math.min(1.0, velocity * (0.82 + intensity * 0.22));
      }

      out.push({ voice, velocity, accent });
    }

    return out;
  }

  getSynthNote(
    step: number,
    bar: number,
    stepDuration: number,
  ): NoteEvent | null {
    const cell = this.riff[step];
    if (!cell) return null;

    const { intensity, variation, fills } = this.macros;
    const phraseBar = bar % 4;
    const isAnswerBar = phraseBar === 1;
    const isTurnaroundBar = phraseBar === 3;

    let active = cell.active && intensity >= cell.minIntensity;
    if (
      !active &&
      isTurnaroundBar &&
      fills >= 0.45 &&
      (step === 14 || step === 15)
    ) {
      active = true;
    }
    if (!active) return null;

    const barRoot = this.getActiveBarRoot(phraseBar, variation);

    let degree = barRoot;
    let octave = 0;
    let accent = cell.accent;
    let slide = cell.slide;

    if (variation >= 0.32 && cell.offset !== 0) {
      if (variation >= 0.62 || cell.accent) {
        degree = barRoot + cell.offset;
      }
    }

    if (variation >= 0.55 && cell.octave > 0) {
      octave = cell.octave;
    }

    if (isAnswerBar && variation >= 0.45 && step === 14) {
      degree = barRoot + 2;
      accent = true;
    }

    if (isTurnaroundBar && step >= 12 && (fills >= 0.3 || variation >= 0.4)) {
      if (step === 14) {
        degree = this.turnaroundDegree;
        accent = true;
      } else if (step === 15) {
        degree = this.scale === "phrygian" ? 1 : this.turnaroundDegree;
        octave = variation >= 0.65 ? 1 : 0;
        slide = this.mode !== "cyber";
        accent = true;
      }
    }

    const midi = degreeToMidi(this.rootMidi + octave * 12, this.scale, degree);
    return {
      midi,
      velocity: cell.velocity,
      durationSec: stepDuration * cell.lengthSteps,
      accent,
      slide,
    };
  }

  getLeadNote(
    step: number,
    bar: number,
    stepDuration: number,
  ): NoteEvent | null {
    if (this.layerMode === "off") return null;

    const { intensity, variation, fills } = this.macros;
    const phraseBar = bar % 4;
    const barRoot = this.getActiveBarRoot(phraseBar, variation);

    // OCTAVE: 4 mutable variations for doubling the S1 riff
    if (this.layerMode === "octave") {
      const s1Note = this.getSynthNote(step, bar, stepDuration);
      if (!s1Note) return null;

      const octVariant = this.leadMutation % 4;
      let allow = false;
      if (octVariant === 0) {
        allow = s1Note.accent || step === 0 || intensity >= 0.78;
      } else if (octVariant === 1) {
        allow = step % 4 === 2 || step === 0;
      } else if (octVariant === 2) {
        allow = step >= 8 && (s1Note.accent || step % 2 === 0);
      } else {
        allow = step % 2 === 0 || s1Note.accent;
      }
      if (!allow) return null;

      return {
        midi: Math.min(84, s1Note.midi + 12),
        velocity: s1Note.accent ? 0.88 : 0.72,
        durationSec: s1Note.durationSec * 0.9,
        accent: s1Note.accent,
        slide: s1Note.slide,
      };
    }

    // PAD: 4 mutable placement and register variations for sustained background chords
    if (this.layerMode === "pad") {
      const padVariant = this.leadMutation % 4;
      const steps =
        padVariant === 0
          ? [0]
          : padVariant === 1
            ? [0, 8]
            : padVariant === 2
              ? [0, 10]
              : [0, 6, 12];

      if (!steps.includes(step)) return null;
      const degOffset = padVariant === 3 && step === 12 ? 4 : 0;
      const midi = degreeToMidi(
        this.rootMidi + 12,
        this.scale,
        barRoot + degOffset,
      );

      return {
        midi,
        velocity: step === 0 ? 0.84 : 0.72,
        durationSec: stepDuration * (steps.length === 1 ? 12.0 : 5.5),
        accent: step === 0 && (phraseBar === 0 || phraseBar === 2),
        slide: false,
      };
    }

    // STAB: structural chord hits on the current bar root
    const isTurnaroundHit = phraseBar === 3 && fills >= 0.45 && step === 14;
    const stabEntry = this.stabMask.find((s) => s.step === step);

    const active =
      (stabEntry !== undefined && intensity >= stabEntry.minIntensity) ||
      isTurnaroundHit;
    if (!active) return null;

    const degree = isTurnaroundHit ? this.turnaroundDegree : barRoot;
    const accent = isTurnaroundHit || (stabEntry?.accent ?? false);
    const midi = degreeToMidi(this.rootMidi + 12, this.scale, degree);

    return {
      midi,
      velocity: accent ? 0.9 : 0.76,
      durationSec: stepDuration * (this.mode === "heavy" ? 2.4 : 1.25),
      accent,
      slide: false,
    };
  }

  private getActiveBarRoot(phraseBar: number, variation: number): number {
    if (variation < 0.22) return 0;
    if (variation < 0.45) {
      return phraseBar >= 2 ? this.barRoots[phraseBar] : 0;
    }
    return this.barRoots[phraseBar];
  }

  private rebuildAll(): void {
    this.initSeedMeta();
    this.barRoots = this.pickProgression();
    this.drums = this.buildDrums();
    this.riff = this.buildRiff();
    this.stabMask = this.buildStabMask();
  }

  private initSeedMeta(): void {
    const rng = new SeededRng(this.seed ^ MODE_HASH[this.mode]);
    this.rootMidi = rng.pick([36, 37, 38, 39, 40, 41]);
    this.dropKickOnBar4 = rng.chance(0.62);
    this.turnaroundDegree = rng.pick([4, 5, 6]);
  }

  private pickProgression(): readonly [number, number, number, number] {
    const bank =
      this.scale === "phrygian" ? PHRYGIAN_PROGRESSIONS : MINOR_PROGRESSIONS;
    const baseIdx = (this.seed ^ MODE_HASH[this.mode]) % bank.length;
    return bank[(baseIdx + this.synthMutation) % bank.length];
  }

  private pickStampTemplate(): StampTemplate {
    const baseIdx = (this.seed ^ MODE_HASH.stamp) % STAMP_TEMPLATES.length;
    return STAMP_TEMPLATES[
      (baseIdx + this.synthMutation) % STAMP_TEMPLATES.length
    ];
  }

  private createEmptyDrums(): DrumPatternMap {
    const empty = (): DrumCell[] =>
      Array.from({ length: 16 }, () => ({
        active: false,
        minIntensity: 0,
        velocity: 0.8,
        accent: false,
      }));
    return { kick: empty(), snare: empty(), hat: empty(), perc: empty() };
  }

  private buildDrums(): DrumPatternMap {
    const m = this.drumMutation;
    const base = (this.seed ^ MODE_HASH[this.mode]) >>> 0;

    switch (this.mode) {
      case "stamp":
        return this.buildStampDrums(base, m);
      case "cyber":
        return this.buildCyberDrums(base, m);
      case "heavy":
        return this.buildHeavyDrums(base, m);
      case "stahl":
      default:
        return this.buildStahlDrums(base, m);
    }
  }

  private buildHatVariant(variant: number, slow = false): DrumCell[] {
    // 5 distinctly different hi-hat patterns, audible even at intensity = 0.55
    const v = ((variant % 5) + 5) % 5;

    return Array.from({ length: 16 }, (_, i) => {
      const isQuarter = i % 4 === 0;
      const isOffbeat = i % 4 === 2;
      const isEighth = i % 2 === 0;

      if (v === 0) {
        // Classic march: offbeats -> 8ths -> 16ths
        return {
          active: true,
          minIntensity: isOffbeat
            ? 0.1
            : isEighth
              ? slow
                ? 0.45
                : 0.36
              : 0.72,
          velocity: isOffbeat ? 0.9 : isEighth ? 0.58 : 0.42,
          accent: isOffbeat,
        };
      }
      if (v === 1) {
        // Tight gallop (x . x x) — sharply shifts the groove
        const gallop = isOffbeat || i % 4 === 3;
        return {
          active: true,
          minIntensity: isOffbeat
            ? 0.1
            : i % 4 === 3
              ? 0.32
              : isQuarter
                ? 0.58
                : 0.78,
          velocity: isOffbeat ? 0.92 : gallop ? 0.66 : 0.44,
          accent: isOffbeat,
        };
      }
      if (v === 2) {
        // Syncopated electro hat with accents on steps 3, 6, 11, 14
        const sync =
          i === 2 || i === 3 || i === 6 || i === 10 || i === 11 || i === 14;
        return {
          active: sync || isEighth,
          minIntensity: sync ? 0.18 : 0.62,
          velocity: i === 6 || i === 14 ? 0.92 : sync ? 0.68 : 0.45,
          accent: i === 6 || i === 14,
        };
      }
      if (v === 3) {
        // Sparse heavy open hat on offbeats only + end-of-bar burst
        const burst = i === 14 || i === 15;
        return {
          active: isOffbeat || burst || isEighth,
          minIntensity: isOffbeat ? 0.12 : burst ? 0.38 : 0.74,
          velocity: isOffbeat ? 0.95 : burst ? 0.76 : 0.48,
          accent: isOffbeat || i === 15,
        };
      }
      // v === 4: fast 16th-note rolls on beats 2 and 4
      const inRoll = (i >= 4 && i <= 7) || (i >= 12 && i <= 15);
      return {
        active: isOffbeat || inRoll || isEighth,
        minIntensity: isOffbeat ? 0.1 : inRoll ? 0.36 : 0.66,
        velocity: isOffbeat ? 0.88 : inRoll ? 0.56 + (i % 4) * 0.08 : 0.48,
        accent: i === 7 || i === 15,
      };
    });
  }

  private buildPercVariant(variant: number): DrumCell[] {
    const presets: readonly { p1: readonly number[]; p2: readonly number[] }[] =
      [
        { p1: [6, 14], p2: [2, 10] },
        { p1: [3, 11], p2: [7, 15] },
        { p1: [4, 12], p2: [6, 14] },
        { p1: [2, 10, 14], p2: [6, 15] },
        { p1: [3, 6, 11], p2: [14, 15] },
      ];
    const chosen =
      presets[((variant % presets.length) + presets.length) % presets.length];

    return Array.from({ length: 16 }, (_, i) => {
      const isP1 = chosen.p1.includes(i);
      const isP2 = chosen.p2.includes(i);
      return {
        active: isP1 || isP2,
        minIntensity: isP1 ? 0.28 : 0.64,
        velocity: isP1 ? 0.88 : 0.6,
        accent: isP1,
      };
    });
  }

  private buildStahlDrums(base: number, m: number): DrumPatternMap {
    const kickPushes: readonly (readonly number[])[] = [
      [14],
      [15],
      [6, 14],
      [3, 14],
      [10, 15],
      [2, 14],
    ];
    const pushSteps = kickPushes[(base + m) % kickPushes.length];

    const kick: DrumCell[] = Array.from({ length: 16 }, (_, i) => {
      const main = i % 4 === 0;
      const push = pushSteps.includes(i);
      return {
        active: main || push,
        minIntensity: main ? 0 : 0.34,
        velocity: main ? 1.0 : 0.8,
        accent: i === 0,
      };
    });

    const snareVariants: readonly {
      main: readonly number[];
      ghost: readonly number[];
    }[] = [
      { main: [4, 12], ghost: [15] },
      { main: [4, 12], ghost: [14, 15] },
      { main: [4, 10, 12], ghost: [15] },
      { main: [4, 12], ghost: [7, 15] },
    ];
    const sn = snareVariants[(base + m) % snareVariants.length];

    const snare: DrumCell[] = Array.from({ length: 16 }, (_, i) => {
      const isMain = sn.main.includes(i);
      const isGhost = sn.ghost.includes(i);
      return {
        active: isMain || isGhost,
        minIntensity: isMain ? 0 : 0.42,
        velocity: isMain ? 0.96 : 0.56,
        accent: i === 4 || i === 12,
      };
    });

    const hat = this.buildHatVariant(base + m);
    const perc = this.buildPercVariant(base + m * 2);

    return { kick, snare, hat, perc };
  }

  private buildStampDrums(base: number, m: number): DrumPatternMap {
    const tpl = this.pickStampTemplate();
    const coreSet = new Set(tpl.core);
    const pushSet = new Set(tpl.push);
    const accentSet = new Set(tpl.accents);

    // Kick locks in unison with the STAMP riff; MUT DRUMS varies extra pushes, snare, hat, and perc
    const extraKickChoices: readonly (readonly number[])[] = [
      [],
      [14],
      [15],
      [6, 15],
    ];
    const extraKicks = extraKickChoices[(base + m) % extraKickChoices.length];

    const kick: DrumCell[] = Array.from({ length: 16 }, (_, i) => {
      const isCore = coreSet.has(i);
      const isPush = pushSet.has(i);
      const isExtra = extraKicks.includes(i);
      return {
        active: isCore || isPush || isExtra,
        minIntensity: isCore ? 0 : isExtra ? 0.36 : 0.62,
        velocity: i === 0 ? 1.0 : isCore ? 0.94 : 0.76,
        accent: accentSet.has(i),
      };
    });

    const snareVariants: readonly {
      main: readonly number[];
      ghost: readonly number[];
    }[] = [
      { main: [4, 12], ghost: [] },
      { main: [4, 12], ghost: [15] },
      { main: [4, 12], ghost: [7, 14] },
      { main: [4, 10, 12], ghost: [15] },
    ];
    const sn = snareVariants[(base + m) % snareVariants.length];

    const snare: DrumCell[] = Array.from({ length: 16 }, (_, i) => {
      const isMain = sn.main.includes(i);
      const isGhost = sn.ghost.includes(i);
      return {
        active: isMain || isGhost,
        minIntensity: isMain ? 0 : 0.4,
        velocity: isMain ? 0.98 : 0.56,
        accent: i === 4 || i === 12,
      };
    });

    const hat = this.buildHatVariant(base + m);
    const perc = this.buildPercVariant(base + m * 2 + 1);

    return { kick, snare, hat, perc };
  }

  private buildCyberDrums(base: number, m: number): DrumPatternMap {
    const kickBank: readonly (readonly number[])[] = [
      [0, 4, 8, 12],
      [0, 6, 8, 12],
      [0, 3, 8, 10],
      [0, 4, 7, 10, 14],
      [0, 6, 10, 12],
    ];
    const mainKicks = kickBank[(base + m) % kickBank.length];

    const kick: DrumCell[] = Array.from({ length: 16 }, (_, i) => {
      const main = mainKicks.includes(i);
      const extra = i === 14 || i === 15;
      return {
        active: main || extra,
        minIntensity: main ? 0 : 0.68,
        velocity: main ? 0.98 : 0.72,
        accent: i === 0 || i === 8,
      };
    });

    const snareBank: readonly {
      main: readonly number[];
      ghost: readonly number[];
    }[] = [
      { main: [4, 12], ghost: [15] },
      { main: [4, 12], ghost: [9, 15] },
      { main: [4, 11, 12], ghost: [14] },
      { main: [4, 12], ghost: [6, 14] },
    ];
    const sn = snareBank[(base + m) % snareBank.length];

    const snare: DrumCell[] = Array.from({ length: 16 }, (_, i) => {
      const isMain = sn.main.includes(i);
      const isGhost = sn.ghost.includes(i);
      return {
        active: isMain || isGhost,
        minIntensity: isMain ? 0 : 0.4,
        velocity: isMain ? 0.94 : 0.58,
        accent: isMain,
      };
    });

    const hat = this.buildHatVariant(base + m + 1);
    const perc = this.buildPercVariant(base + m * 2 + 2);

    return { kick, snare, hat, perc };
  }

  private buildHeavyDrums(base: number, m: number): DrumPatternMap {
    const kickBank: readonly (readonly number[])[] = [
      [0, 10],
      [0, 6, 10],
      [0, 3, 10],
      [0, 6, 11],
      [0, 3, 6, 10],
    ];
    const coreKicks = kickBank[(base + m) % kickBank.length];

    const kick: DrumCell[] = Array.from({ length: 16 }, (_, i) => {
      const isCore = coreKicks.includes(i);
      const isPush = i === 14 || i === 15;
      return {
        active: isCore || isPush,
        minIntensity: isCore ? 0 : i === 14 ? 0.45 : 0.74,
        velocity: i === 0 ? 1.0 : isCore ? 0.94 : 0.76,
        accent: i === 0,
      };
    });

    const snareBank: readonly {
      main: readonly number[];
      ghost: readonly number[];
    }[] = [
      { main: [8], ghost: [15] },
      { main: [8], ghost: [14, 15] },
      { main: [8], ghost: [4, 15] },
      { main: [8], ghost: [11, 14] },
    ];
    const sn = snareBank[(base + m) % snareBank.length];

    const snare: DrumCell[] = Array.from({ length: 16 }, (_, i) => {
      const isMain = sn.main.includes(i);
      const isGhost = sn.ghost.includes(i);
      return {
        active: isMain || isGhost,
        minIntensity: isMain ? 0 : 0.42,
        velocity: isMain ? 1.0 : 0.55,
        accent: isMain,
      };
    });

    const hat = this.buildHatVariant(base + m, true);
    const perc = this.buildPercVariant(base + m * 2 + 3);

    return { kick, snare, hat, perc };
  }

  private buildRiff(): RiffCell[] {
    const m = this.synthMutation;
    const base = (this.seed ^ (MODE_HASH[this.mode] * 17)) >>> 0;

    switch (this.mode) {
      case "stamp":
        return this.buildStampRiff(base, m);
      case "cyber":
        return this.buildCyberRiff(base, m);
      case "heavy":
        return this.buildHeavyRiff(base, m);
      case "stahl":
      default:
        return this.buildStahlRiff(base, m);
    }
  }

  private buildStahlRiff(base: number, m: number): RiffCell[] {
    // 6 distinctly different bass grooves
    const grooveIdx = (base + m) % 6;
    const motifs: readonly (readonly number[])[] = [
      [0, 0, 2, 4, 0, 5, 4, 2],
      [0, 4, 0, 2, 0, 4, 0, 5],
      [0, 0, 0, 4, 2, 0, 5, 4],
      [0, 2, 0, 0, 4, 2, 0, 4],
      [0, 5, 4, 2, 0, 0, 4, 2],
      [0, 0, 4, 5, 0, 2, 4, 0],
    ];
    const motif = motifs[(base + m * 2) % motifs.length];

    return Array.from({ length: 16 }, (_, i) => {
      const isBeat = i % 4 === 0;
      const isOffbeat = i % 4 === 2;
      const isEighth = i % 2 === 0;

      let minIntensity = 0;
      let lengthSteps = 0.9;
      let octave = 0;
      let accent = isOffbeat || i === 0;

      if (grooveIdx === 0) {
        // Rolling 16th bass in the pockets between kicks
        minIntensity = isOffbeat ? 0 : isBeat ? 0.72 : i % 4 === 3 ? 0.2 : 0.44;
      } else if (grooveIdx === 1) {
        // Iron 8th-note march (Eisbrecher / Stahlmann)
        minIntensity = isBeat
          ? 0
          : isOffbeat
            ? 0.14
            : i % 4 === 3
              ? 0.52
              : 0.74;
        lengthSteps = 1.05;
      } else if (grooveIdx === 2) {
        // Metallic gallop (x . x x)
        minIntensity = isBeat
          ? 0
          : isOffbeat
            ? 0.12
            : i % 4 === 3
              ? 0.28
              : 0.78;
      } else if (grooveIdx === 3) {
        // EBM pump: driving offbeat an octave up
        minIntensity = isOffbeat ? 0 : isBeat ? 0.42 : 0.7;
        octave = isOffbeat ? 1 : 0;
        lengthSteps = 1.1;
      } else if (grooveIdx === 4) {
        // Syncopated 3-step push (0, 3, 6, 8, 11, 14)
        const sync = [0, 3, 6, 8, 11, 14].includes(i);
        minIntensity = sync ? 0 : isEighth ? 0.54 : 0.76;
        accent = sync;
        lengthSteps = sync ? 1.15 : 0.75;
      } else {
        // Tight staccato chug
        minIntensity = isEighth ? 0 : i % 4 === 1 ? 0.42 : 0.64;
        lengthSteps = 0.65;
        octave = i === 6 || i === 14 ? 1 : 0;
      }

      if (octave === 0 && isOffbeat && (i === 2 || i === 10)) {
        octave = grooveIdx % 2 === 0 ? 1 : 0;
      }

      const offset = accent ? motif[Math.floor(i / 2) % motif.length] : 0;
      const slide = !isBeat && (i === 7 || i === 15);

      return {
        active: true,
        minIntensity,
        offset,
        octave,
        velocity: accent ? 0.95 : isEighth ? 0.8 : 0.72,
        accent,
        slide,
        lengthSteps,
      };
    });
  }

  private buildStampRiff(base: number, m: number): RiffCell[] {
    const tpl = this.pickStampTemplate();
    const coreSet = new Set(tpl.core);
    const pushSet = new Set(tpl.push);
    const accentSet = new Set(tpl.accents);

    const contours: readonly (readonly number[])[] = [
      [0, 0, 2, 0, 4, 2],
      [0, 0, 4, 0, 2, 0],
      [0, 2, 0, 4, 0, 5],
      [0, 4, 2, 0, 5, 4],
      [0, 0, 5, 4, 0, 2],
      [0, 2, 4, 0, 2, 5],
    ];
    const contour = contours[(base + m) % contours.length];
    let noteCursor = 0;

    return Array.from({ length: 16 }, (_, i) => {
      const isCore = coreSet.has(i);
      const isPush = pushSet.has(i);
      const isChug = !isCore && !isPush && i % 2 === 0;
      const active = isCore || isPush || isChug;
      const offset =
        isCore || isPush ? contour[noteCursor++ % contour.length] : 0;
      const accent = accentSet.has(i);

      return {
        active,
        minIntensity: isCore ? 0 : isPush ? 0.38 : 0.74,
        offset,
        octave: accent && i >= 10 ? 1 : 0,
        velocity: accent ? 0.98 : isCore ? 0.88 : 0.76,
        accent,
        slide: false,
        lengthSteps: isCore ? 1.25 : 0.85,
      };
    });
  }

  private buildCyberRiff(base: number, m: number): RiffCell[] {
    const motifs: readonly (readonly number[])[] = [
      [0, 0, 4, 0, 2, 0, 4, 2],
      [0, 4, 0, 2, 0, 4, 5, 4],
      [0, 0, 2, 4, 0, 2, 4, 0],
      [0, 2, 4, 2, 0, 4, 2, 0],
      [0, 5, 4, 0, 2, 4, 0, 2],
      [0, 4, 2, 4, 0, 5, 4, 2],
    ];
    const motif = motifs[(base + m) % motifs.length];
    const rhythmVariant = (base + m) % 5;

    return Array.from({ length: 16 }, (_, i) => {
      const isQuarter = i % 4 === 0;
      const isOffbeat = i % 4 === 2;
      const isEighth = i % 2 === 0;

      let minIntensity = 0;
      let lengthSteps = 0.78;
      if (rhythmVariant === 0) {
        minIntensity = isQuarter
          ? 0
          : isOffbeat
            ? 0.16
            : i % 4 === 3
              ? 0.42
              : 0.66;
      } else if (rhythmVariant === 1) {
        // Syncopated 8-bit stamp
        const hits = [0, 2, 3, 6, 8, 10, 11, 14].includes(i);
        minIntensity = hits ? 0 : 0.62;
        lengthSteps = 0.62;
      } else if (rhythmVariant === 2) {
        // Tight 8th notes with offbeat accents
        minIntensity = isEighth ? 0 : 0.58;
        lengthSteps = 0.88;
      } else if (rhythmVariant === 3) {
        // Jagged pulse (drops on steps 4 and 12 to leave room for the snare)
        const skipSnare = i === 4 || i === 12;
        minIntensity = skipSnare ? 0.78 : isEighth ? 0.1 : 0.46;
        lengthSteps = 0.68;
      } else {
        // 3-step cyber cycle (0, 3, 6, 9, 12, 15)
        const tri = i % 3 === 0;
        minIntensity = tri ? 0 : isOffbeat ? 0.36 : 0.7;
        lengthSteps = 0.72;
      }

      const offset = motif[i % motif.length];
      const accent = isQuarter || isOffbeat || offset === 4;

      return {
        active: true,
        minIntensity,
        offset,
        octave: i % 8 === 6 || i === 14 ? 1 : 0,
        velocity: accent ? 0.94 : 0.78,
        accent,
        slide: false,
        lengthSteps,
      };
    });
  }

  private buildHeavyRiff(base: number, m: number): RiffCell[] {
    const slotBank: readonly {
      main: readonly number[];
      extra: readonly number[];
    }[] = [
      { main: [0, 6, 8], extra: [3, 12, 14] },
      { main: [0, 8, 10], extra: [4, 14, 15] },
      { main: [0, 3, 8, 11], extra: [6, 14] },
      { main: [0, 6, 10, 12], extra: [2, 14] },
      { main: [0, 8, 12], extra: [3, 6, 14] },
    ];
    const chosen = slotBank[(base + m) % slotBank.length];

    const contours: readonly (readonly number[])[] = [
      [0, 0, 2, 4, 0, 5],
      [0, 4, 2, 0, 5, 4],
      [0, 0, 5, 4, 2, 0],
      [0, 2, 0, 4, 5, 2],
      [0, 5, 0, 4, 2, 4],
    ];
    const contour = contours[(base + m * 2) % contours.length];
    let cursor = 0;

    return Array.from({ length: 16 }, (_, i) => {
      const isMain = chosen.main.includes(i);
      const isExtra = chosen.extra.includes(i);
      const active = isMain || isExtra;
      const offset = active ? contour[cursor++ % contour.length] : 0;

      return {
        active,
        minIntensity: isMain ? 0 : i === 14 ? 0.42 : 0.64,
        offset,
        octave: i === 14 ? 1 : 0,
        velocity: isMain ? 0.98 : 0.82,
        accent: i === 0 || i === 8,
        slide: i === 6 || i === 14,
        lengthSteps: isMain ? 2.4 : 1.3,
      };
    });
  }

  private buildStabMask(): {
    step: number;
    minIntensity: number;
    accent: boolean;
  }[] {
    const base = (this.seed ^ MODE_HASH[this.mode]) >>> 0;
    const m = this.leadMutation;

    if (this.mode === "stamp" && m === 0) {
      const tpl = this.pickStampTemplate();
      return [
        { step: tpl.core[0] ?? 0, minIntensity: 0, accent: true },
        { step: tpl.core[2] ?? 6, minIntensity: 0.25, accent: true },
        { step: tpl.core[4] ?? 10, minIntensity: 0.52, accent: false },
      ];
    }

    const patterns = [
      [
        { step: 0, minIntensity: 0, accent: true },
        { step: 6, minIntensity: 0.28, accent: true },
        { step: 12, minIntensity: 0.54, accent: false },
      ],
      [
        { step: 2, minIntensity: 0, accent: true },
        { step: 10, minIntensity: 0.25, accent: true },
        { step: 14, minIntensity: 0.52, accent: false },
      ],
      [
        { step: 0, minIntensity: 0, accent: true },
        { step: 8, minIntensity: 0.25, accent: true },
        { step: 14, minIntensity: 0.52, accent: false },
      ],
      [
        { step: 4, minIntensity: 0, accent: true },
        { step: 12, minIntensity: 0.25, accent: true },
        { step: 15, minIntensity: 0.58, accent: false },
      ],
      [
        { step: 0, minIntensity: 0, accent: true },
        { step: 3, minIntensity: 0.3, accent: false },
        { step: 10, minIntensity: 0.42, accent: true },
      ],
    ];

    return patterns[(base + m) % patterns.length];
  }
}
