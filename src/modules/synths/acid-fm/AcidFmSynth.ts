import type {
  InstrumentModule,
  ModulePreset,
  NoteEvent,
  ParamDescriptor,
} from "../../../core/types";
import { midiToFreq } from "../../../core/theory/scales";
import { makeSaturationCurve } from "../../../dsp/curves";

const SYNTH_PARAMS: readonly ParamDescriptor[] = [
  {
    id: "synth.wave",
    label: "WAVE",
    min: 0,
    max: 1,
    defaultValue: 0.2,
    curve: "linear",
    format: (v) => (v < 0.35 ? "SAW" : v > 0.65 ? "SQR" : "EBM"),
  },
  {
    id: "synth.fm",
    label: "BITE",
    min: 0,
    max: 1,
    defaultValue: 0.22,
    curve: "linear",
    format: (v) => `${Math.round(v * 100)}%`,
  },
  {
    id: "synth.cutoff",
    label: "CUTOFF",
    min: 220,
    max: 6500,
    defaultValue: 740,
    curve: "log",
    format: (v) =>
      v >= 1000 ? `${(v / 1000).toFixed(2)} kHz` : `${Math.round(v)} Hz`,
  },
  {
    id: "synth.res",
    label: "RES",
    min: 0.7,
    max: 5.5,
    defaultValue: 2.2,
    curve: "linear",
    format: (v) => `Q ${v.toFixed(1)}`,
  },
  {
    id: "synth.env",
    label: "ENV MOD",
    min: 0,
    max: 1,
    defaultValue: 0.48,
    curve: "linear",
    format: (v) => `${Math.round(v * 100)}%`,
  },
  {
    id: "synth.decay",
    label: "DECAY",
    min: 0.14,
    max: 0.65,
    defaultValue: 0.28,
    curve: "exp",
    format: (v) => `${Math.round(v * 1000)} ms`,
  },
  {
    id: "synth.drive",
    label: "DRIVE",
    min: 0,
    max: 1,
    defaultValue: 0.18,
    curve: "linear",
    format: (v) => (v < 0.02 ? "CLEAN" : `${Math.round(v * 100)}%`),
  },
  {
    id: "synth.slide",
    label: "SLIDE",
    min: 0.015,
    max: 0.12,
    defaultValue: 0.045,
    curve: "linear",
    format: (v) => `${Math.round(v * 1000)} ms`,
  },
];

const SYNTH_PRESETS: readonly ModulePreset[] = [
  {
    id: "acid.ebm-punch",
    label: "EBM PUNCH",
    values: {
      "synth.wave": 0.2,
      "synth.fm": 0.22,
      "synth.cutoff": 740,
      "synth.res": 2.2,
      "synth.env": 0.48,
      "synth.decay": 0.28,
      "synth.drive": 0.18,
      "synth.slide": 0.04,
    },
  },
  {
    id: "acid.sub-roll",
    label: "SUB ROLL",
    values: {
      "synth.wave": 0.42,
      "synth.fm": 0.08,
      "synth.cutoff": 620,
      "synth.res": 1.4,
      "synth.env": 0.28,
      "synth.decay": 0.34,
      "synth.drive": 0.1,
      "synth.slide": 0.055,
    },
  },
  {
    id: "acid.303-cut",
    label: "ACID CUT",
    values: {
      "synth.wave": 0.12,
      "synth.fm": 0.16,
      "synth.cutoff": 660,
      "synth.res": 4.6,
      "synth.env": 0.72,
      "synth.decay": 0.3,
      "synth.drive": 0.24,
      "synth.slide": 0.07,
    },
  },
  {
    id: "acid.steel-saw",
    label: "STEEL SAW",
    values: {
      "synth.wave": 0.15,
      "synth.fm": 0.68,
      "synth.cutoff": 1650,
      "synth.res": 2.0,
      "synth.env": 0.44,
      "synth.decay": 0.28,
      "synth.drive": 0.32,
      "synth.slide": 0.03,
    },
  },
];

export class AcidFmSynth implements InstrumentModule {
  readonly id = "synth.acid-fm-v1";
  readonly name = "STAHL BASS";
  readonly kind = "synth" as const;
  readonly params = SYNTH_PARAMS;
  readonly presets = SYNTH_PRESETS;

  private readonly values = new Map<string, number>();

  private ctx: AudioContext | null = null;
  private sawOsc: OscillatorNode | null = null;
  private sqOsc: OscillatorNode | null = null;
  private subOsc: OscillatorNode | null = null;
  private edgeOsc: OscillatorNode | null = null;
  private fmOsc: OscillatorNode | null = null;

  private sawGain: GainNode | null = null;
  private sqGain: GainNode | null = null;
  private subGain: GainNode | null = null;
  private edgeGain: GainNode | null = null;
  private fmDepth: GainNode | null = null;

  private filter: BiquadFilterNode | null = null;
  private subHp: BiquadFilterNode | null = null;
  private shaper: WaveShaperNode | null = null;
  private ampEnv: GainNode | null = null;
  private output: GainNode | null = null;

  private hasPlayedNote = false;

  constructor() {
    for (const p of this.params) {
      this.values.set(p.id, p.defaultValue);
    }
  }

  init(ctx: AudioContext): void {
    this.ctx = ctx;

    this.sawOsc = ctx.createOscillator();
    this.sawOsc.type = "sawtooth";
    this.sawOsc.frequency.value = 73.42;

    this.sqOsc = ctx.createOscillator();
    this.sqOsc.type = "square";
    this.sqOsc.frequency.value = 73.42;

    // Solid fundamental body so the bass never thins out on any preset
    this.subOsc = ctx.createOscillator();
    this.subOsc.type = "triangle";
    this.subOsc.frequency.value = 73.42;

    // Steel upper layer (+1 octave, slight detune) for the BITE control without phase dropouts
    this.edgeOsc = ctx.createOscillator();
    this.edgeOsc.type = "sawtooth";
    this.edgeOsc.frequency.value = 146.83;
    this.edgeOsc.detune.value = 7;

    this.fmOsc = ctx.createOscillator();
    this.fmOsc.type = "sine";
    this.fmOsc.frequency.value = 146.83;

    this.sawGain = ctx.createGain();
    this.sqGain = ctx.createGain();
    this.subGain = ctx.createGain();
    this.subGain.gain.value = 0.42;

    this.edgeGain = ctx.createGain();
    this.edgeGain.gain.value = this.getParam("synth.fm") * 0.36;

    this.fmDepth = ctx.createGain();
    this.fmDepth.gain.value = 0;

    this.filter = ctx.createBiquadFilter();
    this.filter.type = "lowpass";
    this.filter.frequency.value = this.getParam("synth.cutoff");
    this.filter.Q.value = this.getParam("synth.res");

    // Gentle high-pass below 42 Hz removes DC offset while preserving weight on C2..F2
    this.subHp = ctx.createBiquadFilter();
    this.subHp.type = "highpass";
    this.subHp.frequency.value = 42;

    this.shaper = ctx.createWaveShaper();
    this.shaper.oversample = "2x";
    this.shaper.curve = makeSaturationCurve(this.getParam("synth.drive"));

    this.ampEnv = ctx.createGain();
    this.ampEnv.gain.value = 0.0001;

    this.output = ctx.createGain();
    this.output.gain.value = 0.72;

    this.applyWaveMix(this.getParam("synth.wave"), ctx.currentTime);

    this.fmOsc.connect(this.fmDepth);
    this.fmDepth.connect(this.sawOsc.frequency);

    this.sawOsc.connect(this.sawGain);
    this.sqOsc.connect(this.sqGain);
    this.subOsc.connect(this.subGain);
    this.edgeOsc.connect(this.edgeGain);

    this.sawGain.connect(this.filter);
    this.sqGain.connect(this.filter);
    this.subGain.connect(this.filter);
    this.edgeGain.connect(this.filter);

    this.filter.connect(this.subHp);
    this.subHp.connect(this.shaper);
    this.shaper.connect(this.ampEnv);
    this.ampEnv.connect(this.output);

    const now = ctx.currentTime;
    this.sawOsc.start(now);
    this.sqOsc.start(now);
    this.subOsc.start(now);
    this.edgeOsc.start(now);
    this.fmOsc.start(now);
  }

  getOutput(): AudioNode {
    if (!this.output) {
      throw new Error("AcidFmSynth not initialized");
    }
    return this.output;
  }

  setParam(id: string, value: number, time?: number): void {
    const desc = this.params.find((p) => p.id === id);
    if (!desc) return;

    const clamped = Math.min(desc.max, Math.max(desc.min, value));
    this.values.set(id, clamped);

    if (!this.ctx) return;
    const t = time ?? this.ctx.currentTime;

    switch (id) {
      case "synth.wave":
        this.applyWaveMix(clamped, t);
        break;
      case "synth.fm":
        this.edgeGain?.gain.setTargetAtTime(clamped * 0.36, t, 0.012);
        break;
      case "synth.cutoff":
        this.filter?.frequency.setTargetAtTime(clamped, t, 0.012);
        break;
      case "synth.res":
        this.filter?.Q.setTargetAtTime(clamped, t, 0.012);
        break;
      case "synth.drive":
        if (this.shaper) {
          this.shaper.curve = makeSaturationCurve(clamped);
        }
        break;
    }
  }

  getParam(id: string): number {
    return this.values.get(id) ?? 0;
  }

  getState(): Record<string, number> {
    return Object.fromEntries(this.values.entries());
  }

  setState(state: Record<string, number>): void {
    for (const [id, val] of Object.entries(state)) {
      this.setParam(id, val);
    }
  }

  trigger(note: NoteEvent, time: number): void {
    if (
      !this.ctx ||
      !this.sawOsc ||
      !this.sqOsc ||
      !this.subOsc ||
      !this.edgeOsc ||
      !this.fmOsc ||
      !this.fmDepth ||
      !this.filter ||
      !this.ampEnv
    ) {
      return;
    }

    const mod = (note.timbreMod ?? 0) * 0.22; // Subtle breathing without destabilizing the tone
    const freq = midiToFreq(note.midi);
    const subFreq = freq >= 95 ? freq * 0.5 : freq;
    const bite = this.getParam("synth.fm");
    const rawCutoff = Math.max(200, this.getParam("synth.cutoff"));
    const baseCutoff = Math.min(
      6800,
      Math.max(200, rawCutoff * Math.pow(2, mod)),
    );
    const envMod = this.getParam("synth.env");
    const decay = this.getParam("synth.decay") * (note.accent ? 1.15 : 1.0);
    const slideSec = this.getParam("synth.slide");

    // 1. Pitch
    if (note.slide && this.hasPlayedNote) {
      const tau = slideSec * 0.35;
      this.sawOsc.frequency.setTargetAtTime(freq, time, tau);
      this.sqOsc.frequency.setTargetAtTime(freq, time, tau);
      this.subOsc.frequency.setTargetAtTime(subFreq, time, tau);
      this.edgeOsc.frequency.setTargetAtTime(freq * 2.0, time, tau);
      this.fmOsc.frequency.setTargetAtTime(freq * 2.0, time, tau);
    } else {
      this.sawOsc.frequency.setValueAtTime(freq, time);
      this.sqOsc.frequency.setValueAtTime(freq, time);
      this.subOsc.frequency.setValueAtTime(subFreq, time);
      this.edgeOsc.frequency.setValueAtTime(freq * 2.0, time);
      this.fmOsc.frequency.setValueAtTime(freq * 2.0, time);
    }

    // 2. Safe short FM bite (capped at 18% of carrier frequency — no zero-cross dips)
    const peakFm = freq * bite * (note.accent ? 0.18 : 0.12);
    this.fmDepth.gain.cancelScheduledValues(time);
    this.fmDepth.gain.setTargetAtTime(peakFm, time, 0.002);
    this.fmDepth.gain.setTargetAtTime(
      0,
      time + 0.015,
      Math.max(0.025, decay * 0.18),
    );

    // 3. Click-free filter envelope (setTargetAtTime avoids jumps on rapid 16ths)
    const accentBoost = note.accent ? 1.28 : 1.0;
    const sweepHz = envMod * 3400 * accentBoost;
    const peakCutoff = Math.min(9500, baseCutoff + sweepHz);

    this.filter.frequency.cancelScheduledValues(time);
    this.filter.frequency.setTargetAtTime(peakCutoff, time, 0.004);
    this.filter.frequency.setTargetAtTime(
      baseCutoff,
      time + 0.02,
      Math.max(0.055, decay * 0.36),
    );

    // 4. Click-free amplitude envelope preserving full note body
    const targetGain = Math.min(
      0.92,
      note.velocity * (note.accent ? 0.9 : 0.78),
    );
    const holdTime = note.slide
      ? Math.max(0.075, note.durationSec * 0.92)
      : Math.max(0.065, Math.min(note.durationSec * 0.78, decay * 0.5));
    const releaseTau = Math.max(0.04, decay * 0.34);

    this.ampEnv.gain.cancelScheduledValues(time);
    this.ampEnv.gain.setTargetAtTime(targetGain, time, 0.003);
    this.ampEnv.gain.setTargetAtTime(0.0001, time + holdTime, releaseTau);

    this.hasPlayedNote = true;
  }

  allNotesOff(time: number): void {
    if (!this.ampEnv) return;
    this.ampEnv.gain.cancelScheduledValues(time);
    this.ampEnv.gain.setTargetAtTime(0.0001, time, 0.015);
    this.hasPlayedNote = false;
  }

  dispose(): void {
    for (const osc of [
      this.sawOsc,
      this.sqOsc,
      this.subOsc,
      this.edgeOsc,
      this.fmOsc,
    ]) {
      try {
        osc?.stop();
      } catch {
        // Oscillator already stopped
      }
      osc?.disconnect();
    }
    this.sawGain?.disconnect();
    this.sqGain?.disconnect();
    this.subGain?.disconnect();
    this.edgeGain?.disconnect();
    this.fmDepth?.disconnect();
    this.filter?.disconnect();
    this.subHp?.disconnect();
    this.shaper?.disconnect();
    this.ampEnv?.disconnect();
    this.output?.disconnect();
    this.ctx = null;
  }

  private applyWaveMix(wave: number, time: number): void {
    if (!this.sawGain || !this.sqGain) return;
    this.sawGain.gain.setTargetAtTime(0.75 - wave * 0.5, time, 0.01);
    this.sqGain.gain.setTargetAtTime(0.15 + wave * 0.5, time, 0.01);
  }
}
