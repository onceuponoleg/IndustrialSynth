import type {
  FxActionDescriptor,
  FxModule,
  ParamDescriptor,
} from "../../../core/types";
import { makeSaturationCurve } from "../../../dsp/curves";

const FX_PARAMS: readonly ParamDescriptor[] = [
  {
    id: "fx.filter",
    label: "DJ FILTER",
    min: -1,
    max: 1,
    defaultValue: 0,
    curve: "linear",
    bipolar: true,
    format: (v) => {
      if (Math.abs(v) < 0.03) return "FLAT";
      if (v < 0) {
        const t = (-v - 0.03) / 0.97;
        const hz = 18000 * Math.pow(140 / 18000, t);
        return hz >= 1000
          ? `LP ${(hz / 1000).toFixed(1)}k`
          : `LP ${Math.round(hz)}Hz`;
      }
      const t = (v - 0.03) / 0.97;
      const hz = 35 * Math.pow(5500 / 35, t);
      return hz >= 1000
        ? `HP ${(hz / 1000).toFixed(1)}k`
        : `HP ${Math.round(hz)}Hz`;
    },
  },
  {
    id: "fx.drive",
    label: "DRIVE",
    min: 0,
    max: 1,
    defaultValue: 0,
    curve: "linear",
    format: (v) => (v < 0.02 ? "CLEAN" : `${Math.round(v * 100)}%`),
  },
  {
    id: "fx.crush",
    label: "CRUSH",
    min: 0,
    max: 1,
    defaultValue: 0,
    curve: "linear",
    format: (v) => (v < 0.02 ? "CLEAN" : `${Math.round(v * 100)}%`),
  },
  {
    id: "fx.space",
    label: "SPACE",
    min: 0,
    max: 1,
    defaultValue: 0.3,
    curve: "linear",
    format: (v) => (v < 0.02 ? "DRY" : `${Math.round(v * 100)}%`),
  },
];

const FX_ACTIONS: readonly FxActionDescriptor[] = [
  { id: "stutter_1_4", label: "STUT 1/4" },
  { id: "stutter_1_8", label: "STUT 1/8" },
  { id: "stutter_1_16", label: "STUT 1/16" },
  { id: "tape_stop", label: "TAPE STOP" },
];

const GLITCH_WORKLET_CODE = `
class CrushProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'crush', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
    ];
  }

  constructor() {
    super();
    // 300 Hz crossover: bass fundamentals stay clean while mids and highs get crisp 8-bit grit
    this.lpAlpha = 1 - Math.exp((-2 * Math.PI * 300) / sampleRate);
    this.lpL = 0;
    this.lpR = 0;
    this.holdCounter = 0;
    this.heldL = 0;
    this.heldR = 0;
    this.smoothL = 0;
    this.smoothR = 0;
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || output.length === 0) return true;

    const outL = output[0];
    const outR = output[1] ?? output[0];
    const inL = input && input[0] ? input[0] : null;
    const inR = input && input[1] ? input[1] : inL;

    const crush = parameters.crush[0];
    const active = crush > 0.015;
    // Integer decimation 1..16 (down to ~3 kHz) + 9.5..3.5 bits without jitter
    const stepSamples = active ? Math.max(1, Math.min(16, Math.round(1 + Math.pow(crush, 1.35) * 15))) : 1;
    const bitLevels = active ? Math.pow(2, 9.5 - crush * 6.0) : 0;
    const wet = active ? Math.min(0.92, Math.pow(crush, 0.75) * 0.95) : 0;

    for (let i = 0; i < outL.length; i++) {
      const sL = inL ? inL[i] : 0;
      const sR = inR ? inR[i] : 0;

      this.lpL += this.lpAlpha * (sL - this.lpL);
      this.lpR += this.lpAlpha * (sR - this.lpR);

      if (!active) {
        outL[i] = sL;
        if (outR !== outL) outR[i] = sR;
        continue;
      }

      const hiL = sL - this.lpL;
      const hiR = sR - this.lpR;

      if (this.holdCounter <= 0) {
        this.heldL = Math.round(hiL * bitLevels) / bitLevels;
        this.heldR = Math.round(hiR * bitLevels) / bitLevels;
        this.holdCounter = stepSamples;
      }
      this.holdCounter -= 1;

      this.smoothL = this.smoothL * 0.2 + this.heldL * 0.8;
      this.smoothR = this.smoothR * 0.2 + this.heldR * 0.8;

      outL[i] = this.lpL + hiL * (1 - wet) + this.smoothL * wet;
      if (outR !== outL) {
        outR[i] = this.lpR + hiR * (1 - wet) + this.smoothR * wet;
      }
    }

    return true;
  }
}

class StutterProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'stutterActive', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'stutterSamples', defaultValue: 5500, minValue: 256, maxValue: 88200, automationRate: 'k-rate' },
      { name: 'stopActive', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
    ];
  }

  constructor() {
    super();
    this.bufLen = Math.ceil(sampleRate * 2);
    this.ringL = new Float32Array(this.bufLen);
    this.ringR = new Float32Array(this.bufLen);
    this.writeIdx = 0;

    this.wasStuttering = false;
    this.loopStart = 0;
    this.loopLen = 4096;
    this.loopPos = 0;

    this.wasStopping = false;
    this.stopReadPos = 0;
    this.stopSpeed = 1.0;
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || output.length === 0) return true;

    const outL = output[0];
    const outR = output[1] ?? output[0];
    const inL = input && input[0] ? input[0] : null;
    const inR = input && input[1] ? input[1] : inL;

    const stutterOn = parameters.stutterActive[0] > 0.5;
    const stopOn = parameters.stopActive[0] > 0.5;
    const reqLoopLen = Math.floor(parameters.stutterSamples[0]);

    if (stutterOn && !this.wasStuttering) {
      this.loopLen = Math.max(256, Math.min(this.bufLen - 256, reqLoopLen));
      this.loopStart = (this.writeIdx - this.loopLen + this.bufLen) % this.bufLen;
      this.loopPos = 0;
    }
    this.wasStuttering = stutterOn;

    if (stopOn && !this.wasStopping) {
      this.stopReadPos = (this.writeIdx - 2 + this.bufLen) % this.bufLen;
      this.stopSpeed = 1.0;
    }
    this.wasStopping = stopOn;

    const stopDecelPerSample = 1.0 / (sampleRate * 0.34);

    for (let i = 0; i < outL.length; i++) {
      const liveL = inL ? inL[i] : 0;
      const liveR = inR ? inR[i] : 0;

      if (!stutterOn) {
        this.ringL[this.writeIdx] = liveL;
        this.ringR[this.writeIdx] = liveR;
        this.writeIdx = (this.writeIdx + 1) % this.bufLen;
      }

      let sampleL = liveL;
      let sampleR = liveR;

      if (stopOn) {
        this.stopSpeed = Math.max(0, this.stopSpeed - stopDecelPerSample);
        if (this.stopSpeed > 0.002) {
          this.stopReadPos = (this.stopReadPos + this.stopSpeed) % this.bufLen;
          const idx0 = Math.floor(this.stopReadPos);
          const idx1 = (idx0 + 1) % this.bufLen;
          const frac = this.stopReadPos - idx0;
          const fade = Math.min(1.0, this.stopSpeed * 12);
          sampleL = (this.ringL[idx0] * (1 - frac) + this.ringL[idx1] * frac) * fade;
          sampleR = (this.ringR[idx0] * (1 - frac) + this.ringR[idx1] * frac) * fade;
        } else {
          sampleL = 0;
          sampleR = 0;
        }
      } else if (stutterOn) {
        const idx = (this.loopStart + this.loopPos) % this.bufLen;
        const edge = 64;
        let win = 1.0;
        if (this.loopPos < edge) {
          win = this.loopPos / edge;
        } else if (this.loopPos > this.loopLen - edge) {
          win = (this.loopLen - this.loopPos) / edge;
        }
        sampleL = this.ringL[idx] * win;
        sampleR = this.ringR[idx] * win;
        this.loopPos = (this.loopPos + 1) % this.loopLen;
      }

      outL[i] = sampleL;
      if (outR !== outL) {
        outR[i] = sampleR;
      }
    }

    return true;
  }
}

registerProcessor('crush-processor', CrushProcessor);
registerProcessor('stutter-processor', StutterProcessor);
`;

export class MasterFxRack implements FxModule {
  readonly id = "fx.master-rack-v1";
  readonly name = "MASTER FX & GLITCH";
  readonly kind = "fx" as const;
  readonly params = FX_PARAMS;
  readonly momentaryActions = FX_ACTIONS;

  private readonly values = new Map<string, number>();

  private ctx: AudioContext | null = null;
  private bpm = 138;
  private bypassed = false;

  private input: GainNode | null = null;
  private dryInput: GainNode | null = null;
  private output: GainNode | null = null;
  private dryBypassGain: GainNode | null = null;
  private wetBusGain: GainNode | null = null;

  private crushNode: AudioWorkletNode | null = null;
  private fxPostCrush: GainNode | null = null;
  private spaceHp: BiquadFilterNode | null = null;
  private reverbPreDelay: DelayNode | null = null;
  private reverbConvolver: ConvolverNode | null = null;
  private reverbTone: BiquadFilterNode | null = null;
  private reverbWet: GainNode | null = null;

  private delayL: DelayNode | null = null;
  private delayR: DelayNode | null = null;
  private delayToneL: BiquadFilterNode | null = null;
  private delayToneR: BiquadFilterNode | null = null;
  private delayFbL: GainNode | null = null;
  private delayFbR: GainNode | null = null;
  private delayMerger: ChannelMergerNode | null = null;
  private delayWet: GainNode | null = null;

  private mixBus: GainNode | null = null;
  private stutterNode: AudioWorkletNode | null = null;

  private djLowpass: BiquadFilterNode | null = null;
  private djHighpass: BiquadFilterNode | null = null;
  private driveShaper: WaveShaperNode | null = null;
  private driveMakeup: GainNode | null = null;

  constructor() {
    for (const p of this.params) {
      this.values.set(p.id, p.defaultValue);
    }
  }

  async init(ctx: AudioContext): Promise<void> {
    this.ctx = ctx;

    this.input = ctx.createGain();
    this.dryInput = ctx.createGain();
    this.output = ctx.createGain();

    this.dryBypassGain = ctx.createGain();
    this.dryBypassGain.gain.value = 0;

    this.wetBusGain = ctx.createGain();
    this.wetBusGain.gain.value = 1;

    this.input.connect(this.dryBypassGain);
    this.dryInput.connect(this.dryBypassGain);
    this.dryBypassGain.connect(this.output);

    this.fxPostCrush = ctx.createGain();
    this.fxPostCrush.gain.value = 1.0;

    this.mixBus = ctx.createGain();
    this.mixBus.gain.value = 1.0;

    this.djLowpass = ctx.createBiquadFilter();
    this.djLowpass.type = "lowpass";
    this.djLowpass.frequency.value = 20000;
    this.djLowpass.Q.value = 0.7;

    this.djHighpass = ctx.createBiquadFilter();
    this.djHighpass.type = "highpass";
    this.djHighpass.frequency.value = 20;
    this.djHighpass.Q.value = 0.7;

    this.driveShaper = ctx.createWaveShaper();
    this.driveShaper.oversample = "2x";
    this.driveMakeup = ctx.createGain();

    try {
      const blob = new Blob([GLITCH_WORKLET_CODE], {
        type: "application/javascript",
      });
      const blobUrl = URL.createObjectURL(blob);
      try {
        await ctx.audioWorklet.addModule(blobUrl);
      } finally {
        URL.revokeObjectURL(blobUrl);
      }

      this.crushNode = new AudioWorkletNode(ctx, "crush-processor", {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
      });
      this.stutterNode = new AudioWorkletNode(ctx, "stutter-processor", {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
      });

      this.input.connect(this.crushNode);
      this.crushNode.connect(this.fxPostCrush);

      this.mixBus.connect(this.stutterNode);
      this.stutterNode.connect(this.djLowpass);
    } catch (err) {
      console.warn(
        "Glitch AudioWorklet unavailable, continuing without crush/stutter:",
        err,
      );
      this.input.connect(this.fxPostCrush);
      this.mixBus.connect(this.djLowpass);
    }

    // Parallel SPACE after CRUSH (dry signal stays at 100%, ambience strictly above 220 Hz)
    this.fxPostCrush.connect(this.mixBus);
    this.dryInput.connect(this.mixBus);

    this.spaceHp = ctx.createBiquadFilter();
    this.spaceHp.type = "highpass";
    this.spaceHp.frequency.value = 220;
    this.spaceHp.Q.value = 0.7;

    this.reverbPreDelay = ctx.createDelay(0.1);
    this.reverbPreDelay.delayTime.value = 0.018;

    this.reverbConvolver = ctx.createConvolver();
    this.reverbConvolver.normalize = true;
    this.reverbConvolver.buffer = this.createSteelHallImpulse(ctx);

    this.reverbTone = ctx.createBiquadFilter();
    this.reverbTone.type = "lowpass";
    this.reverbTone.frequency.value = 5800;

    this.reverbWet = ctx.createGain();

    this.delayL = ctx.createDelay(2.0);
    this.delayR = ctx.createDelay(2.0);

    this.delayToneL = ctx.createBiquadFilter();
    this.delayToneL.type = "lowpass";
    this.delayToneL.frequency.value = 5200;

    this.delayToneR = ctx.createBiquadFilter();
    this.delayToneR.type = "lowpass";
    this.delayToneR.frequency.value = 5200;

    this.delayFbL = ctx.createGain();
    this.delayFbR = ctx.createGain();

    this.delayMerger = ctx.createChannelMerger(2);
    this.delayWet = ctx.createGain();

    this.fxPostCrush.connect(this.spaceHp);

    this.spaceHp.connect(this.reverbPreDelay);
    this.reverbPreDelay.connect(this.reverbConvolver);
    this.reverbConvolver.connect(this.reverbTone);
    this.reverbTone.connect(this.reverbWet);
    this.reverbWet.connect(this.mixBus);

    this.spaceHp.connect(this.delayL);
    this.delayL.connect(this.delayToneL);
    this.delayToneL.connect(this.delayFbL);
    this.delayFbL.connect(this.delayR);
    this.delayR.connect(this.delayToneR);
    this.delayToneR.connect(this.delayFbR);
    this.delayFbR.connect(this.delayL);

    this.delayToneL.connect(this.delayMerger, 0, 0);
    this.delayToneR.connect(this.delayMerger, 0, 1);
    this.delayMerger.connect(this.delayWet);
    this.delayWet.connect(this.mixBus);

    this.djLowpass.connect(this.djHighpass);
    this.djHighpass.connect(this.driveShaper);
    this.driveShaper.connect(this.driveMakeup);
    this.driveMakeup.connect(this.wetBusGain);
    this.wetBusGain.connect(this.output);

    const now = ctx.currentTime;
    this.setBpm(this.bpm);
    this.applyFilter(this.getParam("fx.filter"), now);
    this.applyDrive(this.getParam("fx.drive"), now);
    this.applyCrush(this.getParam("fx.crush"), now);
    this.applySpace(this.getParam("fx.space"), now);
    this.setBypass(this.bypassed);
  }

  getInput(): AudioNode {
    if (!this.input) throw new Error("MasterFxRack not initialized");
    return this.input;
  }

  getDryInput(): AudioNode {
    if (!this.dryInput) throw new Error("MasterFxRack not initialized");
    return this.dryInput;
  }

  getOutput(): AudioNode {
    if (!this.output) throw new Error("MasterFxRack not initialized");
    return this.output;
  }

  setBpm(bpm: number): void {
    this.bpm = bpm;
    if (!this.ctx || !this.delayL || !this.delayR) return;
    const dottedEighthSec = Math.min(1.8, (60 / bpm / 4) * 3);
    const t = this.ctx.currentTime;
    this.delayL.delayTime.setTargetAtTime(dottedEighthSec, t, 0.03);
    this.delayR.delayTime.setTargetAtTime(dottedEighthSec, t, 0.03);
  }

  setBypass(bypassed: boolean): void {
    this.bypassed = bypassed;
    if (!this.ctx || !this.dryBypassGain || !this.wetBusGain) return;
    const t = this.ctx.currentTime;
    this.dryBypassGain.gain.setTargetAtTime(bypassed ? 1 : 0, t, 0.015);
    this.wetBusGain.gain.setTargetAtTime(bypassed ? 0 : 1, t, 0.015);
  }

  setParam(id: string, value: number, time?: number): void {
    const desc = this.params.find((p) => p.id === id);
    if (!desc) return;
    const clamped = Math.min(desc.max, Math.max(desc.min, value));
    this.values.set(id, clamped);

    if (!this.ctx) return;
    const t = time ?? this.ctx.currentTime;

    switch (id) {
      case "fx.filter":
        this.applyFilter(clamped, t);
        break;
      case "fx.drive":
        this.applyDrive(clamped, t);
        break;
      case "fx.crush":
        this.applyCrush(clamped, t);
        break;
      case "fx.space":
        this.applySpace(clamped, t);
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

  triggerMomentary(actionId: string, active: boolean, time: number): void {
    if (!this.ctx || !this.stutterNode) return;

    const stutterActive = this.stutterNode.parameters.get("stutterActive");
    const stutterSamples = this.stutterNode.parameters.get("stutterSamples");
    const stopActive = this.stutterNode.parameters.get("stopActive");

    if (actionId === "tape_stop") {
      stopActive?.setValueAtTime(active ? 1 : 0, time);
      return;
    }

    const beatSec = 60 / this.bpm;
    let sliceSec = beatSec / 2;
    if (actionId === "stutter_1_4") sliceSec = beatSec;
    else if (actionId === "stutter_1_8") sliceSec = beatSec / 2;
    else if (actionId === "stutter_1_16") sliceSec = beatSec / 4;

    if (active) {
      stutterSamples?.setValueAtTime(
        Math.round(sliceSec * this.ctx.sampleRate),
        time,
      );
      stutterActive?.setValueAtTime(1, time);
    } else {
      stutterActive?.setValueAtTime(0, time);
    }
  }

  dispose(): void {
    this.input?.disconnect();
    this.dryInput?.disconnect();
    this.output?.disconnect();
    this.dryBypassGain?.disconnect();
    this.wetBusGain?.disconnect();
    this.crushNode?.disconnect();
    this.fxPostCrush?.disconnect();
    this.spaceHp?.disconnect();
    this.reverbPreDelay?.disconnect();
    this.reverbConvolver?.disconnect();
    this.reverbTone?.disconnect();
    this.reverbWet?.disconnect();
    this.delayL?.disconnect();
    this.delayR?.disconnect();
    this.delayToneL?.disconnect();
    this.delayToneR?.disconnect();
    this.delayFbL?.disconnect();
    this.delayFbR?.disconnect();
    this.delayMerger?.disconnect();
    this.delayWet?.disconnect();
    this.mixBus?.disconnect();
    this.stutterNode?.disconnect();
    this.djLowpass?.disconnect();
    this.djHighpass?.disconnect();
    this.driveShaper?.disconnect();
    this.driveMakeup?.disconnect();
    this.ctx = null;
  }

  private applyFilter(v: number, time: number): void {
    if (!this.djLowpass || !this.djHighpass) return;
    if (Math.abs(v) < 0.03) {
      this.djLowpass.frequency.setTargetAtTime(20000, time, 0.015);
      this.djLowpass.Q.setTargetAtTime(0.7, time, 0.015);
      this.djHighpass.frequency.setTargetAtTime(20, time, 0.015);
      this.djHighpass.Q.setTargetAtTime(0.7, time, 0.015);
    } else if (v < 0) {
      const t = (-v - 0.03) / 0.97;
      const lpFreq = 18000 * Math.pow(140 / 18000, t);
      this.djLowpass.frequency.setTargetAtTime(lpFreq, time, 0.015);
      this.djLowpass.Q.setTargetAtTime(0.9 + t * 2.8, time, 0.015);
      this.djHighpass.frequency.setTargetAtTime(20, time, 0.015);
      this.djHighpass.Q.setTargetAtTime(0.7, time, 0.015);
    } else {
      const t = (v - 0.03) / 0.97;
      const hpFreq = 35 * Math.pow(5500 / 35, t);
      this.djHighpass.frequency.setTargetAtTime(hpFreq, time, 0.015);
      this.djHighpass.Q.setTargetAtTime(0.9 + t * 2.6, time, 0.015);
      this.djLowpass.frequency.setTargetAtTime(20000, time, 0.015);
      this.djLowpass.Q.setTargetAtTime(0.7, time, 0.015);
    }
  }

  private applyDrive(v: number, time: number): void {
    if (!this.driveShaper || !this.driveMakeup) return;
    this.driveShaper.curve = makeSaturationCurve(v * 0.72);
    this.driveMakeup.gain.setTargetAtTime(1.0 - v * 0.12, time, 0.02);
  }

  private applyCrush(v: number, time: number): void {
    const param = this.crushNode?.parameters.get("crush");
    param?.setTargetAtTime(v, time, 0.015);
  }

  private applySpace(v: number, time: number): void {
    if (!this.reverbWet || !this.delayWet || !this.delayFbL || !this.delayFbR) {
      return;
    }
    const revGain = Math.pow(v, 0.8) * 0.56;
    const delGain = Math.pow(v, 0.85) * 0.42;
    const fb = 0.22 + v * 0.36;

    this.reverbWet.gain.setTargetAtTime(revGain, time, 0.02);
    this.delayWet.gain.setTargetAtTime(delGain, time, 0.02);
    this.delayFbL.gain.setTargetAtTime(fb, time, 0.02);
    this.delayFbR.gain.setTargetAtTime(fb, time, 0.02);
  }

  private createSteelHallImpulse(ctx: AudioContext): AudioBuffer {
    const duration = 1.55;
    const sr = ctx.sampleRate;
    const length = Math.floor(sr * duration);
    const buffer = ctx.createBuffer(2, length, sr);

    const earlyTaps = [
      { ms: 13, gain: 0.18 },
      { ms: 27, gain: 0.14 },
      { ms: 44, gain: 0.1 },
    ];

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let lp = 0;
      let hp = 0;

      for (let i = 0; i < length; i++) {
        const progress = i / length;
        const white = Math.random() * 2 - 1;
        const damp = 0.24 + progress * 0.52;
        lp = lp * damp + white * (1 - damp);
        hp = hp * 0.97 + lp * 0.03;
        const clean = lp - hp;

        const env = Math.pow(1 - progress, 2.55);
        data[i] = clean * env;
      }

      for (const tap of earlyTaps) {
        const idx = Math.floor(((tap.ms + ch * 3.0) / 1000) * sr);
        if (idx < length) {
          data[idx] += (ch === 0 ? 1 : -1) * tap.gain;
        }
      }
    }

    return buffer;
  }
}
