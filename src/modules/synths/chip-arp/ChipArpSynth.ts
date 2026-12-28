import type {
  InstrumentModule,
  ModulePreset,
  NoteEvent,
  ParamDescriptor,
} from "../../../core/types";
import { midiToFreq } from "../../../core/theory/scales";
import { makeSaturationCurve } from "../../../dsp/curves";

const DUTY_LABELS = ["12.5%", "25%", "50%"] as const;

// Clean consonant intervals only — no dissonant buzz intervals
const ARP_CHORDS: readonly { label: string; offsets: readonly number[] }[] = [
  { label: "OFF", offsets: [0] },
  { label: "OCT", offsets: [0, 12] },
  { label: "5TH", offsets: [0, 7] },
  { label: "5TH+", offsets: [0, 7, 12] },
  { label: "MIN", offsets: [0, 3, 7] },
];

const CHIP_PARAMS: readonly ParamDescriptor[] = [
  {
    id: "chip.duty",
    label: "PULSE",
    min: 0,
    max: 2,
    defaultValue: 0,
    curve: "stepped",
    step: 1,
    format: (v) => DUTY_LABELS[Math.round(v)] ?? "12.5%",
  },
  {
    id: "chip.chord",
    label: "ARP",
    min: 0,
    max: ARP_CHORDS.length - 1,
    defaultValue: 0,
    curve: "stepped",
    step: 1,
    format: (v) => ARP_CHORDS[Math.round(v)]?.label ?? "OFF",
  },
  {
    id: "chip.speed",
    label: "RATE",
    min: 8,
    max: 28,
    defaultValue: 16,
    curve: "linear",
    format: (v) => `${Math.round(v)} Hz`,
  },
  {
    id: "chip.octave",
    label: "OCTAVE",
    min: -1,
    max: 2,
    defaultValue: 1,
    curve: "stepped",
    step: 1,
    format: (v) => {
      const n = Math.round(v);
      return n > 0 ? `+${n} OCT` : `${n} OCT`;
    },
  },
  {
    id: "chip.cutoff",
    label: "TONE",
    min: 600,
    max: 12000,
    defaultValue: 5200,
    curve: "log",
    format: (v) =>
      v >= 1000 ? `${(v / 1000).toFixed(1)} kHz` : `${Math.round(v)} Hz`,
  },
  {
    id: "chip.decay",
    label: "DECAY",
    min: 0.1,
    max: 0.55,
    defaultValue: 0.28,
    curve: "exp",
    format: (v) => `${Math.round(v * 1000)} ms`,
  },
  {
    id: "chip.sub",
    label: "SUB",
    min: 0,
    max: 1,
    defaultValue: 0.3,
    curve: "linear",
    format: (v) => `${Math.round(v * 100)}%`,
  },
  {
    id: "chip.drive",
    label: "DRIVE",
    min: 0,
    max: 1,
    defaultValue: 0.16,
    curve: "linear",
    format: (v) => (v < 0.02 ? "CLEAN" : `${Math.round(v * 100)}%`),
  },
];

const CHIP_PRESETS: readonly ModulePreset[] = [
  {
    id: "chip.cyber-lead",
    label: "CYBER LEAD",
    values: {
      "chip.duty": 0,
      "chip.chord": 0,
      "chip.speed": 16,
      "chip.octave": 1,
      "chip.cutoff": 5600,
      "chip.decay": 0.3,
      "chip.sub": 0.28,
      "chip.drive": 0.14,
    },
  },
  {
    id: "chip.pulse-riff",
    label: "PULSE RIFF",
    values: {
      "chip.duty": 1,
      "chip.chord": 0,
      "chip.speed": 16,
      "chip.octave": 0,
      "chip.cutoff": 3800,
      "chip.decay": 0.25,
      "chip.sub": 0.52,
      "chip.drive": 0.18,
    },
  },
  {
    id: "chip.dark-5th",
    label: "DARK 5TH",
    values: {
      "chip.duty": 1,
      "chip.chord": 2, // Clean fifth [0, 7] instead of a toy-like octave
      "chip.speed": 12,
      "chip.octave": 0,
      "chip.cutoff": 3100,
      "chip.decay": 0.28,
      "chip.sub": 0.12,
      "chip.drive": 0.06,
    },
  },
  {
    id: "chip.steel-8b",
    label: "STEEL 8B",
    values: {
      "chip.duty": 2,
      "chip.chord": 0,
      "chip.speed": 16,
      "chip.octave": 0,
      "chip.cutoff": 4800,
      "chip.decay": 0.32,
      "chip.sub": 0.3,
      "chip.drive": 0.14,
    },
  },
];

interface ActiveChipVoice {
  stop: (time: number) => void;
}

export class ChipArpSynth implements InstrumentModule {
  readonly id = "synth.chip-arp-v1";
  readonly name = "CYBER 8-BIT";
  readonly kind = "synth" as const;
  readonly params = CHIP_PARAMS;
  readonly presets = CHIP_PRESETS;

  private readonly values = new Map<string, number>();
  private readonly activeVoices = new Set<ActiveChipVoice>();

  private ctx: AudioContext | null = null;
  private pulseWaves: PeriodicWave[] = [];
  private voiceBus: GainNode | null = null;
  private hpFilter: BiquadFilterNode | null = null;
  private lpFilter: BiquadFilterNode | null = null;
  private shaper: WaveShaperNode | null = null;
  private output: GainNode | null = null;

  constructor() {
    for (const p of this.params) {
      this.values.set(p.id, p.defaultValue);
    }
  }

  init(ctx: AudioContext): void {
    this.ctx = ctx;

    this.pulseWaves = [
      this.createPulseWave(ctx, 0.125),
      this.createPulseWave(ctx, 0.25),
      this.createPulseWave(ctx, 0.5),
    ];

    this.voiceBus = ctx.createGain();
    this.voiceBus.gain.value = 0.85;

    this.hpFilter = ctx.createBiquadFilter();
    this.hpFilter.type = "highpass";
    this.hpFilter.frequency.value = 90;

    this.lpFilter = ctx.createBiquadFilter();
    this.lpFilter.type = "lowpass";
    this.lpFilter.frequency.value = this.getParam("chip.cutoff");
    this.lpFilter.Q.value = 1.4;

    this.shaper = ctx.createWaveShaper();
    this.shaper.oversample = "2x";
    this.shaper.curve = makeSaturationCurve(this.getParam("chip.drive"));

    this.output = ctx.createGain();
    this.output.gain.value = 0.68;

    this.voiceBus.connect(this.hpFilter);
    this.hpFilter.connect(this.lpFilter);
    this.lpFilter.connect(this.shaper);
    this.shaper.connect(this.output);
  }

  getOutput(): AudioNode {
    if (!this.output) {
      throw new Error("ChipArpSynth not initialized");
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

    if (id === "chip.cutoff" && this.lpFilter) {
      this.lpFilter.frequency.setTargetAtTime(clamped, t, 0.012);
    } else if (id === "chip.drive" && this.shaper) {
      this.shaper.curve = makeSaturationCurve(clamped);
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
    if (!this.ctx || !this.voiceBus || this.pulseWaves.length === 0) return;

    if (this.activeVoices.size >= 4) {
      const oldest = this.activeVoices.values().next().value;
      if (oldest) {
        oldest.stop(time);
        this.activeVoices.delete(oldest);
      }
    }

    const dutyIdx = Math.min(
      2,
      Math.max(0, Math.round(this.getParam("chip.duty"))),
    );
    const chordIdx = Math.min(
      ARP_CHORDS.length - 1,
      Math.max(0, Math.round(this.getParam("chip.chord"))),
    );
    const arpOffsets = ARP_CHORDS[chordIdx].offsets;
    const arpRate = this.getParam("chip.speed");
    const octaveShift = Math.round(this.getParam("chip.octave"));
    const decay = this.getParam("chip.decay") * (note.accent ? 1.2 : 1.0);
    const subAmt = this.getParam("chip.sub");

    const baseMidi = Math.min(88, Math.max(32, note.midi + octaveShift * 12));
    const holdDur = Math.max(
      0.055,
      Math.min(note.durationSec * 0.72, decay * 0.5),
    );
    const totalDur = holdDur + Math.max(0.07, decay * 0.85);
    const stopAt = time + totalDur + 0.025;

    const osc = this.ctx.createOscillator();
    osc.setPeriodicWave(this.pulseWaves[dutyIdx]);

    const subOsc = this.ctx.createOscillator();
    subOsc.type = "square";
    const subGain = this.ctx.createGain();
    subGain.gain.value = subAmt * 0.42;
    subOsc.frequency.setValueAtTime(
      midiToFreq(Math.max(28, baseMidi - 12)),
      time,
    );

    if (arpOffsets.length === 1) {
      osc.frequency.setValueAtTime(midiToFreq(baseMidi), time);
    } else {
      const stepPeriod = 1 / arpRate;
      const stepCount = Math.max(
        1,
        Math.min(12, Math.ceil(totalDur / stepPeriod)),
      );
      for (let i = 0; i < stepCount; i++) {
        const t = time + i * stepPeriod;
        const semitone = arpOffsets[i % arpOffsets.length];
        osc.frequency.setValueAtTime(midiToFreq(baseMidi + semitone), t);
      }
    }

    const env = this.ctx.createGain();
    const peakGain = Math.min(0.92, note.velocity * (note.accent ? 0.9 : 0.74));
    env.gain.setValueAtTime(0.0005, time);
    env.gain.linearRampToValueAtTime(peakGain, time + 0.002);
    env.gain.setValueAtTime(peakGain * 0.88, time + holdDur);
    env.gain.exponentialRampToValueAtTime(0.0005, time + totalDur);

    osc.connect(env);
    subOsc.connect(subGain);
    subGain.connect(env);
    env.connect(this.voiceBus);

    if (this.lpFilter) {
      const mod = note.timbreMod ?? 0;
      const baseCut = this.getParam("chip.cutoff");
      const drifted = Math.min(
        13000,
        Math.max(480, baseCut * Math.pow(2, mod * 0.55)),
      );
      const peakCut = note.accent ? Math.min(13500, drifted * 1.35) : drifted;
      this.lpFilter.frequency.setTargetAtTime(peakCut, time, 0.004);
      this.lpFilter.frequency.setTargetAtTime(drifted, time + 0.03, 0.06);
    }

    const handle: ActiveChipVoice = {
      stop: (stopTime: number) => {
        try {
          env.gain.cancelScheduledValues(stopTime);
          env.gain.setTargetAtTime(0.0001, stopTime, 0.006);
          osc.stop(stopTime + 0.025);
          subOsc.stop(stopTime + 0.025);
        } catch {
          // Voice already stopped
        }
      },
    };

    this.activeVoices.add(handle);
    osc.onended = () => {
      this.activeVoices.delete(handle);
      osc.disconnect();
      subOsc.disconnect();
      subGain.disconnect();
      env.disconnect();
    };

    osc.start(time);
    subOsc.start(time);
    osc.stop(stopAt);
    subOsc.stop(stopAt);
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
    this.lpFilter?.disconnect();
    this.shaper?.disconnect();
    this.output?.disconnect();
    this.pulseWaves = [];
    this.ctx = null;
  }

  private createPulseWave(ctx: AudioContext, duty: number): PeriodicWave {
    const harmonics = 48;
    const real = new Float32Array(harmonics);
    const imag = new Float32Array(harmonics);
    real[0] = 0;
    imag[0] = 0;

    for (let n = 1; n < harmonics; n++) {
      real[n] = (2 / (Math.PI * n)) * Math.sin(Math.PI * n * duty);
      imag[n] = 0;
    }
    return ctx.createPeriodicWave(real, imag, { disableNormalization: false });
  }
}
