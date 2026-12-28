import type {
  DrumModule,
  DrumVoiceId,
  ParamDescriptor,
} from "../../../core/types";
import { makeSaturationCurve } from "../../../dsp/curves";
import {
  createLfsrNoiseBuffer,
  createWhiteNoiseBuffer,
} from "../../../dsp/noise";

const DRUM_PARAMS: readonly ParamDescriptor[] = [
  // KICK
  {
    id: "kick.tune",
    label: "TUNE",
    min: 36,
    max: 72,
    defaultValue: 46,
    curve: "log",
    group: "KICK",
    format: (v) => `${v.toFixed(0)} Hz`,
  },
  {
    id: "kick.decay",
    label: "DECAY",
    min: 0.12,
    max: 0.55,
    defaultValue: 0.26,
    curve: "exp",
    group: "KICK",
    format: (v) => `${Math.round(v * 1000)} ms`,
  },
  {
    id: "kick.drive",
    label: "DRIVE",
    min: 0,
    max: 1,
    defaultValue: 0.18,
    curve: "linear",
    group: "KICK",
    format: (v) => `${Math.round(v * 100)}%`,
  },
  {
    id: "kick.rumble",
    label: "RUMBLE",
    min: 0,
    max: 1,
    defaultValue: 0,
    curve: "linear",
    group: "KICK",
    format: (v) => (v < 0.02 ? "OFF" : `${Math.round(v * 100)}%`),
  },
  // SNARE
  {
    id: "snare.tone",
    label: "TONE",
    min: 0,
    max: 1,
    defaultValue: 0.52,
    curve: "linear",
    group: "SNARE",
    format: (v) => `${Math.round(v * 100)}%`,
  },
  {
    id: "snare.decay",
    label: "DECAY",
    min: 0.06,
    max: 0.36,
    defaultValue: 0.16,
    curve: "exp",
    group: "SNARE",
    format: (v) => `${Math.round(v * 1000)} ms`,
  },
  // HAT (8-BIT LFSR)
  {
    id: "hat.decay",
    label: "DECAY",
    min: 0.025,
    max: 0.24,
    defaultValue: 0.068,
    curve: "exp",
    group: "HAT",
    format: (v) => `${Math.round(v * 1000)} ms`,
  },
  {
    id: "hat.grit",
    label: "GRIT",
    min: 0,
    max: 1,
    defaultValue: 0.52,
    curve: "linear",
    group: "HAT",
    format: (v) => `${Math.round(v * 100)}%`,
  },
  // INDUSTRIAL METAL PERC
  {
    id: "perc.pitch",
    label: "CLANG",
    min: 160,
    max: 720,
    defaultValue: 280,
    curve: "log",
    group: "PERC",
    format: (v) => `${Math.round(v)} Hz`,
  },
  {
    id: "perc.metal",
    label: "GRIND",
    min: 0,
    max: 1,
    defaultValue: 0.45,
    curve: "linear",
    group: "PERC",
    format: (v) => `${Math.round(v * 100)}%`,
  },
];

export class IndustrialDrums implements DrumModule {
  readonly id = "drums.industrial-v1";
  readonly name = "IND-DRUMS MK1";
  readonly kind = "drums" as const;
  readonly voices: readonly DrumVoiceId[] = ["kick", "snare", "hat", "perc"];
  readonly params = DRUM_PARAMS;

  private readonly values = new Map<string, number>();
  private readonly muted = new Set<DrumVoiceId>();

  private ctx: AudioContext | null = null;
  private topOutput: GainNode | null = null;
  private kickOutput: GainNode | null = null;

  private kickBus: GainNode | null = null;
  private kickShaper: WaveShaperNode | null = null;
  private rumbleConvolver: ConvolverNode | null = null;
  private rumbleHp: BiquadFilterNode | null = null;
  private rumbleLp: BiquadFilterNode | null = null;
  private rumbleDuck: GainNode | null = null;
  private rumbleLevel: GainNode | null = null;

  private snareBus: GainNode | null = null;
  private snareShaper: WaveShaperNode | null = null;
  private hatBus: GainNode | null = null;

  private percBus: GainNode | null = null;
  private percShaper: WaveShaperNode | null = null;
  private percHighpass: BiquadFilterNode | null = null;
  private percResDelay: DelayNode | null = null;
  private percResFeedback: GainNode | null = null;
  private percResWet: GainNode | null = null;
  private percOutGain: GainNode | null = null;

  private whiteNoise: AudioBuffer | null = null;
  private lfsrNoise: AudioBuffer | null = null;

  constructor() {
    for (const p of this.params) {
      this.values.set(p.id, p.defaultValue);
    }
  }

  init(ctx: AudioContext): void {
    this.ctx = ctx;

    // Separate outputs: kick (dry bus) and top drums (routed to SPACE / CRUSH)
    this.kickOutput = ctx.createGain();
    this.kickOutput.gain.value = 0.88;

    this.topOutput = ctx.createGain();
    this.topOutput.gain.value = 0.88;

    this.whiteNoise = createWhiteNoiseBuffer(ctx, 2.0);
    this.lfsrNoise = createLfsrNoiseBuffer(ctx, 2.0, 3);

    // --- KICK + CLEAN OPTIONAL RUMBLE ---
    this.kickBus = ctx.createGain();
    this.kickShaper = ctx.createWaveShaper();
    this.kickShaper.oversample = "2x";
    this.kickShaper.curve = makeSaturationCurve(this.getParam("kick.drive"));

    this.kickBus.connect(this.kickShaper);
    this.kickShaper.connect(this.kickOutput);

    this.rumbleConvolver = ctx.createConvolver();
    this.rumbleConvolver.buffer = this.createRumbleImpulse(ctx);

    this.rumbleHp = ctx.createBiquadFilter();
    this.rumbleHp.type = "highpass";
    this.rumbleHp.frequency.value = 38;

    this.rumbleLp = ctx.createBiquadFilter();
    this.rumbleLp.type = "lowpass";
    this.rumbleLp.frequency.value = 98;
    this.rumbleLp.Q.value = 1.1;

    this.rumbleDuck = ctx.createGain();
    this.rumbleDuck.gain.value = 1.0;

    this.rumbleLevel = ctx.createGain();
    this.rumbleLevel.gain.value = this.getParam("kick.rumble") * 0.55;

    this.kickShaper.connect(this.rumbleConvolver);
    this.rumbleConvolver.connect(this.rumbleHp);
    this.rumbleHp.connect(this.rumbleLp);
    this.rumbleLp.connect(this.rumbleDuck);
    this.rumbleDuck.connect(this.rumbleLevel);
    this.rumbleLevel.connect(this.kickOutput);

    // --- SNARE BUS ---
    this.snareBus = ctx.createGain();
    this.snareBus.gain.value = 0.78;
    this.snareShaper = ctx.createWaveShaper();
    this.snareShaper.curve = makeSaturationCurve(0.22);
    this.snareBus.connect(this.snareShaper);
    this.snareShaper.connect(this.topOutput);

    // --- HAT BUS ---
    this.hatBus = ctx.createGain();
    this.hatBus.gain.value = 0.42;
    this.hatBus.connect(this.topOutput);

    // --- INDUSTRIAL METAL PERC BUS ---
    this.percBus = ctx.createGain();
    this.percShaper = ctx.createWaveShaper();
    this.percShaper.oversample = "2x";
    this.percShaper.curve = makeSaturationCurve(
      0.15 + this.getParam("perc.metal") * 0.65,
    );

    this.percHighpass = ctx.createBiquadFilter();
    this.percHighpass.type = "highpass";
    this.percHighpass.frequency.value = 420;

    this.percResDelay = ctx.createDelay(0.1);
    this.percResDelay.delayTime.value = 0.017;

    this.percResFeedback = ctx.createGain();
    this.percResFeedback.gain.value = 0.16 + this.getParam("perc.metal") * 0.28;

    this.percResWet = ctx.createGain();
    this.percResWet.gain.value = 0.28;

    this.percOutGain = ctx.createGain();
    this.percOutGain.gain.value = 0.34;

    this.percBus.connect(this.percShaper);
    this.percShaper.connect(this.percHighpass);
    this.percHighpass.connect(this.percOutGain);

    this.percHighpass.connect(this.percResDelay);
    this.percResDelay.connect(this.percResFeedback);
    this.percResFeedback.connect(this.percResDelay);
    this.percResDelay.connect(this.percResWet);
    this.percResWet.connect(this.percOutGain);

    this.percOutGain.connect(this.topOutput);
  }

  getOutput(): AudioNode {
    if (!this.topOutput) {
      throw new Error("IndustrialDrums not initialized");
    }
    return this.topOutput;
  }

  getKickOutput(): AudioNode {
    if (!this.kickOutput) {
      throw new Error("IndustrialDrums not initialized");
    }
    return this.kickOutput;
  }

  setParam(id: string, value: number, time?: number): void {
    const desc = this.params.find((p) => p.id === id);
    if (!desc) return;

    const clamped = Math.min(desc.max, Math.max(desc.min, value));
    this.values.set(id, clamped);

    if (!this.ctx) return;
    const t = time ?? this.ctx.currentTime;

    if (id === "kick.drive" && this.kickShaper) {
      this.kickShaper.curve = makeSaturationCurve(clamped);
    } else if (id === "kick.rumble" && this.rumbleLevel) {
      this.rumbleLevel.gain.setTargetAtTime(clamped * 0.55, t, 0.015);
    } else if (id === "perc.metal" && this.percShaper && this.percResFeedback) {
      this.percShaper.curve = makeSaturationCurve(0.15 + clamped * 0.65);
      this.percResFeedback.gain.setTargetAtTime(
        0.16 + clamped * 0.28,
        t,
        0.015,
      );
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

  setVoiceMute(voice: DrumVoiceId, muted: boolean): void {
    if (muted) {
      this.muted.add(voice);
    } else {
      this.muted.delete(voice);
    }
  }

  isVoiceMuted(voice: DrumVoiceId): boolean {
    return this.muted.has(voice);
  }

  getVoiceMutes(): DrumVoiceId[] {
    return Array.from(this.muted.values());
  }

  setVoiceMutes(voices: readonly DrumVoiceId[]): void {
    this.muted.clear();
    for (const v of voices) {
      if (this.voices.includes(v)) {
        this.muted.add(v);
      }
    }
  }

  triggerVoice(
    voice: DrumVoiceId,
    velocity: number,
    accent: boolean,
    time: number,
  ): void {
    if (!this.ctx || this.muted.has(voice)) return;
    switch (voice) {
      case "kick":
        this.triggerKick(velocity, accent, time);
        break;
      case "snare":
        this.triggerSnare(velocity, accent, time);
        break;
      case "hat":
        this.triggerHat(velocity, accent, time);
        break;
      case "perc":
        this.triggerPerc(velocity, accent, time);
        break;
    }
  }

  dispose(): void {
    this.topOutput?.disconnect();
    this.kickOutput?.disconnect();
    this.kickBus?.disconnect();
    this.kickShaper?.disconnect();
    this.rumbleConvolver?.disconnect();
    this.rumbleHp?.disconnect();
    this.rumbleLp?.disconnect();
    this.rumbleDuck?.disconnect();
    this.rumbleLevel?.disconnect();
    this.snareBus?.disconnect();
    this.snareShaper?.disconnect();
    this.hatBus?.disconnect();
    this.percBus?.disconnect();
    this.percShaper?.disconnect();
    this.percHighpass?.disconnect();
    this.percResDelay?.disconnect();
    this.percResFeedback?.disconnect();
    this.percResWet?.disconnect();
    this.percOutGain?.disconnect();
    this.ctx = null;
  }

  private triggerKick(velocity: number, accent: boolean, time: number): void {
    if (!this.ctx || !this.kickBus) return;

    const tune = this.getParam("kick.tune");
    const decay = this.getParam("kick.decay");
    const gainScale = velocity * (accent ? 1.08 : 0.94);

    // 1. Clean, punchy kick body
    const osc = this.ctx.createOscillator();
    const env = this.ctx.createGain();
    osc.type = "sine";

    osc.frequency.setValueAtTime(tune * 4.4, time);
    osc.frequency.exponentialRampToValueAtTime(tune * 1.4, time + 0.018);
    osc.frequency.exponentialRampToValueAtTime(tune, time + 0.068);

    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(0.95 * gainScale, time + 0.002);
    env.gain.exponentialRampToValueAtTime(0.0001, time + decay);

    osc.connect(env);
    env.connect(this.kickBus);
    osc.start(time);
    osc.stop(time + decay + 0.02);

    // 2. Short steel attack click (definition without muddy overdrive)
    const clickOsc = this.ctx.createOscillator();
    const clickEnv = this.ctx.createGain();
    clickOsc.type = "triangle";
    clickOsc.frequency.setValueAtTime(1650, time);
    clickOsc.frequency.exponentialRampToValueAtTime(220, time + 0.011);

    clickEnv.gain.setValueAtTime(0.0001, time);
    clickEnv.gain.linearRampToValueAtTime(0.24 * gainScale, time + 0.001);
    clickEnv.gain.exponentialRampToValueAtTime(0.0001, time + 0.013);

    clickOsc.connect(clickEnv);
    clickEnv.connect(this.kickBus);
    clickOsc.start(time);
    clickOsc.stop(time + 0.018);

    // Sidechain ducking for the optional rumble
    if (this.rumbleDuck && this.getParam("kick.rumble") > 0.01) {
      this.rumbleDuck.gain.setValueAtTime(0.05, time);
      this.rumbleDuck.gain.linearRampToValueAtTime(1.0, time + 0.075);
    }
  }

  private triggerSnare(velocity: number, accent: boolean, time: number): void {
    if (!this.ctx || !this.snareBus || !this.whiteNoise) return;

    const tone = this.getParam("snare.tone");
    const decay = this.getParam("snare.decay") * (accent ? 1.22 : 1.0);
    const gainScale = velocity * (accent ? 1.12 : 0.88);

    const noiseSrc = this.ctx.createBufferSource();
    noiseSrc.buffer = this.whiteNoise;

    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(1500 + tone * 2600, time);
    bp.Q.value = 0.85;

    const hp = this.ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.setValueAtTime(520 + tone * 800, time);

    const noiseEnv = this.ctx.createGain();
    noiseEnv.gain.setValueAtTime(0.0001, time);
    noiseEnv.gain.linearRampToValueAtTime(0.85 * gainScale, time + 0.0015);
    noiseEnv.gain.exponentialRampToValueAtTime(0.0001, time + decay);

    noiseSrc.connect(bp);
    bp.connect(hp);
    hp.connect(noiseEnv);
    noiseEnv.connect(this.snareBus);

    const offset =
      Math.random() * Math.max(0.01, this.whiteNoise.duration - decay - 0.05);
    noiseSrc.start(time, offset, decay + 0.03);

    const bodyOsc = this.ctx.createOscillator();
    bodyOsc.type = "triangle";
    bodyOsc.frequency.setValueAtTime(200 + tone * 140, time);
    bodyOsc.frequency.exponentialRampToValueAtTime(115, time + 0.04);

    const bodyEnv = this.ctx.createGain();
    bodyEnv.gain.setValueAtTime(0.0001, time);
    bodyEnv.gain.linearRampToValueAtTime(0.68 * gainScale, time + 0.0015);
    bodyEnv.gain.exponentialRampToValueAtTime(0.0001, time + 0.08);

    bodyOsc.connect(bodyEnv);
    bodyEnv.connect(this.snareBus);
    bodyOsc.start(time);
    bodyOsc.stop(time + 0.09);
  }

  private triggerHat(velocity: number, accent: boolean, time: number): void {
    if (!this.ctx || !this.hatBus || !this.lfsrNoise) return;

    const grit = this.getParam("hat.grit");
    const decay = this.getParam("hat.decay") * (accent ? 1.8 : 1.0);
    const gainScale = velocity * (accent ? 1.12 : 0.82);

    const src = this.ctx.createBufferSource();
    src.buffer = this.lfsrNoise;
    src.playbackRate.setValueAtTime(0.6 + grit * 1.1, time);

    const hp = this.ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.setValueAtTime(5000 + grit * 3600, time);
    hp.Q.value = 1.4;

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(0.78 * gainScale, time + 0.0015);
    env.gain.exponentialRampToValueAtTime(0.0001, time + decay);

    src.connect(hp);
    hp.connect(env);
    env.connect(this.hatBus);

    const maxOffset = Math.max(0.01, this.lfsrNoise.duration - decay - 0.1);
    src.start(time, Math.random() * maxOffset, decay + 0.04);
  }

  private triggerPerc(velocity: number, accent: boolean, time: number): void {
    if (!this.ctx || !this.percBus || !this.lfsrNoise) return;

    const basePitch = this.getParam("perc.pitch") * (accent ? 1.12 : 1.0);
    const grind = this.getParam("perc.metal");
    const decay = accent ? 0.13 : 0.072;
    const gainScale = velocity * (accent ? 1.1 : 0.84);

    const clusterSum = this.ctx.createGain();
    clusterSum.gain.value = 0.42;

    const ratios: readonly { mult: number; type: OscillatorType }[] = [
      { mult: 1.0, type: "square" },
      { mult: 1.47, type: "sawtooth" },
      { mult: 2.09, type: "square" },
    ];

    const oscs: OscillatorNode[] = [];
    for (const r of ratios) {
      const osc = this.ctx.createOscillator();
      osc.type = r.type;
      const targetFreq = basePitch * r.mult;
      osc.frequency.setValueAtTime(targetFreq * 1.32, time);
      osc.frequency.exponentialRampToValueAtTime(targetFreq, time + 0.012);
      osc.connect(clusterSum);
      osc.start(time);
      osc.stop(time + decay + 0.02);
      oscs.push(osc);
    }

    const fmMod = this.ctx.createOscillator();
    fmMod.type = "square";
    fmMod.frequency.setValueAtTime(basePitch * 3.17, time);
    const fmGain = this.ctx.createGain();
    fmGain.gain.setValueAtTime(basePitch * (0.6 + grind * 3.6), time);
    fmGain.gain.exponentialRampToValueAtTime(10, time + decay);
    fmMod.connect(fmGain);
    fmGain.connect(oscs[0].frequency);
    fmMod.start(time);
    fmMod.stop(time + decay + 0.02);

    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(
      Math.min(6000, basePitch * (2.5 + grind * 2.8)),
      time,
    );
    bp.Q.value = 2.6 + grind * 3.0;

    const bodyEnv = this.ctx.createGain();
    bodyEnv.gain.setValueAtTime(0.0001, time);
    bodyEnv.gain.linearRampToValueAtTime(0.9 * gainScale, time + 0.0015);
    bodyEnv.gain.exponentialRampToValueAtTime(0.0001, time + decay);

    clusterSum.connect(bp);
    bp.connect(bodyEnv);
    bodyEnv.connect(this.percBus);

    const strike = this.ctx.createBufferSource();
    strike.buffer = this.lfsrNoise;
    strike.playbackRate.setValueAtTime(1.1 + grind * 0.85, time);

    const strikeBp = this.ctx.createBiquadFilter();
    strikeBp.type = "bandpass";
    strikeBp.frequency.setValueAtTime(2400 + grind * 2400, time);
    strikeBp.Q.value = 1.6;

    const strikeEnv = this.ctx.createGain();
    strikeEnv.gain.setValueAtTime(0.0001, time);
    strikeEnv.gain.linearRampToValueAtTime(0.75 * gainScale, time + 0.001);
    strikeEnv.gain.exponentialRampToValueAtTime(0.0001, time + 0.02);

    strike.connect(strikeBp);
    strikeBp.connect(strikeEnv);
    strikeEnv.connect(this.percBus);

    const offset =
      Math.random() * Math.max(0.01, this.lfsrNoise.duration - 0.1);
    strike.start(time, offset, 0.028);
  }

  private createRumbleImpulse(ctx: AudioContext): AudioBuffer {
    const duration = 0.28;
    const length = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let prev = 0;
      for (let i = 0; i < length; i++) {
        const progress = i / length;
        const white = Math.random() * 2 - 1;
        prev = prev * 0.88 + white * 0.12;
        const decayEnv = Math.pow(1 - progress, 2.8);
        data[i] = prev * decayEnv;
      }
    }
    return buffer;
  }
}
