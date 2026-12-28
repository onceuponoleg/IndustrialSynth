import type {
  InstrumentModule,
  ModulePreset,
  NoteEvent,
  ParamDescriptor,
} from "../../../core/types";
import { midiToFreq } from "../../../core/theory/scales";
import { makeSaturationCurve } from "../../../dsp/curves";

// Consonant cold chords for NDH / industrial without intermodulation mud
const STAB_CHORDS: readonly { label: string; intervals: readonly number[] }[] =
  [
    { label: "5TH", intervals: [0, 7] },
    { label: "5TH+", intervals: [0, 7, 12] },
    { label: "MIN", intervals: [0, 3, 7] },
    { label: "SUS2", intervals: [0, 2, 7] },
    { label: "OCT", intervals: [0, 12] },
  ];

const STAB_PARAMS: readonly ParamDescriptor[] = [
  {
    id: "stab.chord",
    label: "CHORD",
    min: 0,
    max: STAB_CHORDS.length - 1,
    defaultValue: 1, // 5TH+ by default — clean steel power chord
    curve: "stepped",
    step: 1,
    format: (v) => STAB_CHORDS[Math.round(v)]?.label ?? "5TH+",
  },
  {
    id: "stab.octave",
    label: "OCTAVE",
    min: 0,
    max: 2,
    defaultValue: 1,
    curve: "stepped",
    step: 1,
    format: (v) => `+${Math.round(v)} OCT`,
  },
  {
    id: "stab.detune",
    label: "DETUNE",
    min: 0,
    max: 26,
    defaultValue: 11,
    curve: "linear",
    format: (v) => `${Math.round(v)} ct`,
  },
  {
    id: "stab.metal",
    label: "EDGE",
    min: 0,
    max: 1,
    defaultValue: 0.35,
    curve: "linear",
    format: (v) => `${Math.round(v * 100)}%`,
  },
  {
    id: "stab.cutoff",
    label: "CUTOFF",
    min: 280,
    max: 7500,
    defaultValue: 1350,
    curve: "log",
    format: (v) =>
      v >= 1000 ? `${(v / 1000).toFixed(2)} kHz` : `${Math.round(v)} Hz`,
  },
  {
    id: "stab.res",
    label: "RES",
    min: 0.7,
    max: 7.5,
    defaultValue: 2.2,
    curve: "exp",
    format: (v) => `Q ${v.toFixed(1)}`,
  },
  {
    id: "stab.decay",
    label: "DECAY",
    min: 0.12,
    max: 0.85,
    defaultValue: 0.32,
    curve: "exp",
    format: (v) => `${Math.round(v * 1000)} ms`,
  },
  {
    id: "stab.drive",
    label: "DRIVE",
    min: 0,
    max: 1,
    defaultValue: 0.18,
    curve: "linear",
    format: (v) => (v < 0.02 ? "CLEAN" : `${Math.round(v * 100)}%`),
  },
];

const STAB_PRESETS: readonly ModulePreset[] = [
  {
    id: "stab.stahl-5th",
    label: "STAHL 5TH",
    values: {
      "stab.chord": 1,
      "stab.octave": 1,
      "stab.detune": 11,
      "stab.metal": 0.42,
      "stab.cutoff": 1450,
      "stab.res": 2.4,
      "stab.decay": 0.28,
      "stab.drive": 0.2,
    },
  },
  {
    id: "stab.cold-min",
    label: "COLD MIN",
    values: {
      "stab.chord": 2,
      "stab.octave": 1,
      "stab.detune": 14,
      "stab.metal": 0.28,
      "stab.cutoff": 980,
      "stab.res": 3.2,
      "stab.decay": 0.36,
      "stab.drive": 0.1,
    },
  },
  {
    id: "stab.ice-brass",
    label: "ICE BRASS",
    values: {
      "stab.chord": 4,
      "stab.octave": 1,
      "stab.detune": 18,
      "stab.metal": 0.58,
      "stab.cutoff": 1950,
      "stab.res": 1.8,
      "stab.decay": 0.46,
      "stab.drive": 0.26,
    },
  },
  {
    id: "stab.dark-sus",
    label: "DARK SUS2",
    values: {
      "stab.chord": 3,
      "stab.octave": 0,
      "stab.detune": 16,
      "stab.metal": 0.22,
      "stab.cutoff": 780,
      "stab.res": 1.6,
      "stab.decay": 0.68,
      "stab.drive": 0.08,
    },
  },
];

interface ActiveStabVoice {
  stop: (time: number) => void;
}

export class MetalStabSynth implements InstrumentModule {
  readonly id = "synth.metal-stab-v1";
  readonly name = "IRON CHORD";
  readonly kind = "synth" as const;
  readonly params = STAB_PARAMS;
  readonly presets = STAB_PRESETS;

  private readonly values = new Map<string, number>();
  private readonly activeVoices = new Set<ActiveStabVoice>();

  private ctx: AudioContext | null = null;
  private voiceBus: GainNode | null = null;
  private hpFilter: BiquadFilterNode | null = null;
  private edgeShelf: BiquadFilterNode | null = null;
  private shaper: WaveShaperNode | null = null;
  private output: GainNode | null = null;

  constructor() {
    for (const p of this.params) {
      this.values.set(p.id, p.defaultValue);
    }
  }

  init(ctx: AudioContext): void {
    this.ctx = ctx;

    this.voiceBus = ctx.createGain();
    this.voiceBus.gain.value = 0.78;

    // Clean high-pass below 130 Hz so chords sit strictly above the kick and bass
    this.hpFilter = ctx.createBiquadFilter();
    this.hpFilter.type = "highpass";
    this.hpFilter.frequency.value = 130;

    // Cold steel brilliance without mud (controlled by the EDGE knob)
    this.edgeShelf = ctx.createBiquadFilter();
    this.edgeShelf.type = "highshelf";
    this.edgeShelf.frequency.value = 2200;
    this.edgeShelf.gain.value = -2 + this.getParam("stab.metal") * 8;

    this.shaper = ctx.createWaveShaper();
    this.shaper.oversample = "2x";
    this.shaper.curve = makeSaturationCurve(this.getParam("stab.drive"));

    this.output = ctx.createGain();
    this.output.gain.value = 0.78;

    this.voiceBus.connect(this.hpFilter);
    this.hpFilter.connect(this.edgeShelf);
    this.edgeShelf.connect(this.shaper);
    this.shaper.connect(this.output);
  }

  getOutput(): AudioNode {
    if (!this.output) {
      throw new Error("MetalStabSynth not initialized");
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

    if (id === "stab.drive" && this.shaper) {
      this.shaper.curve = makeSaturationCurve(clamped);
    } else if (id === "stab.metal" && this.edgeShelf) {
      this.edgeShelf.gain.setTargetAtTime(-2 + clamped * 8, t, 0.02);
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
    if (!this.ctx || !this.voiceBus) return;

    if (this.activeVoices.size >= 4) {
      const oldest = this.activeVoices.values().next().value;
      if (oldest) {
        oldest.stop(time);
        this.activeVoices.delete(oldest);
      }
    }

    const chordIdx = Math.min(
      STAB_CHORDS.length - 1,
      Math.max(0, Math.round(this.getParam("stab.chord"))),
    );
    const intervals = STAB_CHORDS[chordIdx].intervals;
    const octave = Math.round(this.getParam("stab.octave"));
    const detuneCents = this.getParam("stab.detune");
    const edgeAmt = this.getParam("stab.metal");
    const mod = note.timbreMod ?? 0;

    const rawCutoff = this.getParam("stab.cutoff");
    const baseCutoff = Math.min(
      8000,
      Math.max(240, rawCutoff * Math.pow(2, mod * 0.55)),
    );
    const res = this.getParam("stab.res");
    const decay = this.getParam("stab.decay") * (note.accent ? 1.25 : 1.0);

    const baseMidi = Math.min(76, Math.max(44, note.midi + octave * 12));
    const holdDur = Math.max(
      0.06,
      Math.min(note.durationSec * 0.75, decay * 0.45),
    );
    const totalDur = holdDur + Math.max(0.08, decay * 0.9);
    const stopAt = time + totalDur + 0.04;

    // Dedicated filter per chord hit so overlapping voices never hijack each other
    const voiceFilter = this.ctx.createBiquadFilter();
    voiceFilter.type = "lowpass";
    voiceFilter.Q.setValueAtTime(res, time);

    const sweepHz = (1200 + edgeAmt * 3800) * (note.accent ? 1.35 : 1.0);
    const peakCutoff = Math.min(11500, baseCutoff + sweepHz);
    voiceFilter.frequency.setValueAtTime(baseCutoff, time);
    voiceFilter.frequency.linearRampToValueAtTime(peakCutoff, time + 0.008);
    voiceFilter.frequency.exponentialRampToValueAtTime(
      Math.max(200, baseCutoff),
      time + totalDur * 0.9,
    );

    const env = this.ctx.createGain();
    const peakGain = Math.min(
      0.88,
      note.velocity * (note.accent ? 0.85 : 0.68),
    );
    env.gain.setValueAtTime(0.0005, time);
    env.gain.linearRampToValueAtTime(peakGain, time + 0.004);
    env.gain.setValueAtTime(peakGain * 0.88, time + holdDur);
    env.gain.exponentialRampToValueAtTime(0.0005, time + totalDur);

    const perNoteGain = this.ctx.createGain();
    perNoteGain.gain.value = 1 / (intervals.length * 1.55);

    perNoteGain.connect(voiceFilter);
    voiceFilter.connect(env);
    env.connect(this.voiceBus);

    const oscs: OscillatorNode[] = [];
    for (let i = 0; i < intervals.length; i++) {
      const f = midiToFreq(baseMidi + intervals[i]);

      const oscA = this.ctx.createOscillator();
      oscA.type = "sawtooth";
      oscA.frequency.setValueAtTime(f, time);
      oscA.detune.setValueAtTime(-detuneCents, time);

      const oscB = this.ctx.createOscillator();
      oscB.type = i === 0 ? "square" : "sawtooth";
      oscB.frequency.setValueAtTime(f, time);
      oscB.detune.setValueAtTime(detuneCents, time);

      oscA.connect(perNoteGain);
      oscB.connect(perNoteGain);
      oscs.push(oscA, oscB);
    }

    const handle: ActiveStabVoice = {
      stop: (stopTime: number) => {
        try {
          env.gain.cancelScheduledValues(stopTime);
          env.gain.setTargetAtTime(0.0001, stopTime, 0.008);
          for (const o of oscs) {
            o.stop(stopTime + 0.03);
          }
        } catch {
          // Voice already stopped
        }
      },
    };

    this.activeVoices.add(handle);
    oscs[0].onended = () => {
      this.activeVoices.delete(handle);
      for (const o of oscs) {
        o.disconnect();
      }
      perNoteGain.disconnect();
      voiceFilter.disconnect();
      env.disconnect();
    };

    for (const o of oscs) {
      o.start(time);
      o.stop(stopAt);
    }
  }

  allNotesOff(time: number): void {
    for (const v of this.activeVoices) {
      v.stop(time);
    }
    this.activeVoices.clear();
  }

  dispose(): void {
    if (this.ctx) {
      this.allNotesOff(this.ctx.currentTime);
    }
    this.voiceBus?.disconnect();
    this.hpFilter?.disconnect();
    this.edgeShelf?.disconnect();
    this.shaper?.disconnect();
    this.output?.disconnect();
    this.ctx = null;
  }
}
