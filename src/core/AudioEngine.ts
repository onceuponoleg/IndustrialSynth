import { ClockScheduler } from "./ClockScheduler";
import { EventBus } from "./EventBus";
import { PatternEngine } from "./generator/PatternEngine";
import type { ModuleRegistry, SynthEntry } from "./ModuleRegistry";
import type {
  ClockTick,
  DrumModule,
  FxModule,
  LayerModeId,
  GrooveModeId,
  InstrumentModule,
  MacroState,
  MixerChannelId,
  ScaleId,
  SceneSnapshot,
  SynthSlotId,
} from "./types";

export type { MixerChannelId };

export interface ChannelLevels {
  drums: number;
  s1: number;
  s2: number;
  master: number;
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private preFxBus: GainNode | null = null;
  private masterGain: GainNode | null = null;
  private drumsGain: GainNode | null = null;
  private drumsKickGain: GainNode | null = null;
  private synthGains: Record<SynthSlotId, GainNode | null> = {
    s1: null,
    s2: null,
  };
  private limiter: DynamicsCompressorNode | null = null;

  private masterAnalyser: AnalyserNode | null = null;
  private drumsAnalyser: AnalyserNode | null = null;
  private synthAnalysers: Record<SynthSlotId, AnalyserNode | null> = {
    s1: null,
    s2: null,
  };
  private readonly meterBuf = new Float32Array(256);

  private readonly synths: Record<SynthSlotId, InstrumentModule>;
  private readonly synthStates: Record<
    SynthSlotId,
    Map<string, Record<string, number>>
  > = {
    s1: new Map(),
    s2: new Map(),
  };
  private readonly swapVersions: Record<SynthSlotId, number> = { s1: 0, s2: 0 };

  private initialized = false;
  private fxBypassed = false;
  private readonly muted: Record<"drums" | "s1" | "s2", boolean> = {
    drums: false,
    s1: false,
    s2: false,
  };
  private readonly channelGains: Record<MixerChannelId, number> = {
    drums: 0.78,
    s1: 0.8,
    s2: 0.58,
    master: 0.82,
  };

  readonly bus: EventBus;
  readonly clock: ClockScheduler;
  readonly drums: DrumModule;
  readonly registry: ModuleRegistry;
  readonly fx: FxModule;
  readonly patterns: PatternEngine;

  constructor(
    bus: EventBus,
    drums: DrumModule,
    registry: ModuleRegistry,
    fx: FxModule,
    initialS1Id = "synth.acid-fm-v1",
    initialS2Id = "synth.metal-stab-v1",
  ) {
    this.bus = bus;
    this.drums = drums;
    this.registry = registry;
    this.fx = fx;
    this.synths = {
      s1: this.registry.createSynth(initialS1Id),
      s2: this.registry.createSynth(initialS2Id),
    };
    this.patterns = new PatternEngine();
    this.clock = new ClockScheduler((tick) => this.handleTick(tick));
  }

  getSynth(slot: SynthSlotId): InstrumentModule {
    return this.synths[slot];
  }

  getAvailableSynths(): readonly SynthEntry[] {
    return this.registry.getSynthList();
  }

  async ensureInitialized(): Promise<void> {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: "interactive" });

      this.drumsGain = this.ctx.createGain();
      this.drumsGain.gain.value = this.muted.drums
        ? 0
        : this.channelGains.drums;

      this.drumsKickGain = this.ctx.createGain();
      this.drumsKickGain.gain.value = this.muted.drums
        ? 0
        : this.channelGains.drums;

      this.drumsAnalyser = this.ctx.createAnalyser();
      this.drumsAnalyser.fftSize = 256;

      this.preFxBus = this.ctx.createGain();
      this.preFxBus.gain.value = 1.0;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.channelGains.master;

      this.limiter = this.ctx.createDynamicsCompressor();
      this.limiter.threshold.value = -1.0;
      this.limiter.knee.value = 2;
      this.limiter.ratio.value = 20;
      this.limiter.attack.value = 0.001;
      this.limiter.release.value = 0.045;

      this.masterAnalyser = this.ctx.createAnalyser();
      this.masterAnalyser.fftSize = 2048;
      this.masterAnalyser.smoothingTimeConstant = 0.8;

      await this.drums.init(this.ctx);
      await this.fx.init(this.ctx);
      this.fx.setBpm(this.clock.getBpm());

      // Top drums -> FX bus (SPACE + CRUSH)
      this.drums.getOutput().connect(this.drumsGain);
      this.drumsGain.connect(this.drumsAnalyser);
      this.drumsGain.connect(this.preFxBus);

      // Kick -> dry FX bus (bypassing SPACE and CRUSH)
      const kickOut = this.drums.getKickOutput?.();
      const fxDryIn = this.fx.getDryInput?.();
      if (kickOut) {
        kickOut.connect(this.drumsKickGain);
        this.drumsKickGain.connect(this.drumsAnalyser);
        this.drumsKickGain.connect(fxDryIn ?? this.preFxBus);
      }

      for (const slot of ["s1", "s2"] as const) {
        const gain = this.ctx.createGain();
        gain.gain.value = this.muted[slot] ? 0 : this.channelGains[slot];

        const analyser = this.ctx.createAnalyser();
        analyser.fftSize = 256;

        this.synthGains[slot] = gain;
        this.synthAnalysers[slot] = analyser;

        await this.synths[slot].init(this.ctx);
        this.synths[slot].getOutput().connect(gain);
        gain.connect(analyser);
        analyser.connect(this.preFxBus);
      }

      this.preFxBus.connect(this.fx.getInput());
      this.fx.getOutput().connect(this.masterGain);
      this.masterGain.connect(this.limiter);
      this.limiter.connect(this.masterAnalyser);
      this.masterAnalyser.connect(this.ctx.destination);

      this.clock.attach(this.ctx);
      this.initialized = true;
    }

    if (this.ctx.state === "suspended") {
      await this.ctx.resume();
    }
  }

  async swapSynth(
    slot: SynthSlotId,
    moduleId: string,
  ): Promise<InstrumentModule> {
    if (this.synths[slot].id === moduleId) {
      return this.synths[slot];
    }

    const version = ++this.swapVersions[slot];
    const oldSynth = this.synths[slot];
    this.synthStates[slot].set(oldSynth.id, oldSynth.getState());

    const nextSynth = this.registry.createSynth(moduleId);
    const savedState = this.synthStates[slot].get(moduleId);
    if (savedState) {
      nextSynth.setState(savedState);
    }

    const slotGain = this.synthGains[slot];
    if (this.ctx && slotGain) {
      await nextSynth.init(this.ctx);
      if (version !== this.swapVersions[slot]) {
        nextSynth.dispose();
        return this.synths[slot];
      }
      nextSynth.getOutput().connect(slotGain);
    }

    this.synths[slot] = nextSynth;

    if (this.ctx) {
      oldSynth.allNotesOff(this.ctx.currentTime);
      oldSynth.dispose();
    }

    this.bus.emit("synth:change", {
      slot,
      moduleId: nextSynth.id,
      name: nextSynth.name,
    });
    this.bus.emit("ui:paramFocus", {
      module: slot === "s1" ? "SYNTH S1" : "SYNTH S2",
      label: "ENGINE",
      valueText: nextSynth.name,
    });

    return nextSynth;
  }

  async togglePlay(): Promise<boolean> {
    if (this.clock.isRunning()) {
      this.clock.stop();
      if (this.ctx) {
        this.synths.s1.allNotesOff(this.ctx.currentTime);
        this.synths.s2.allNotesOff(this.ctx.currentTime);
      }
      this.bus.emit("transport:state", { playing: false });
      return false;
    }

    await this.ensureInitialized();
    this.clock.start();
    this.bus.emit("transport:state", { playing: true });
    return true;
  }

  setBpm(bpm: number): void {
    this.clock.setBpm(bpm);
    this.fx.setBpm(this.clock.getBpm());
    this.bus.emit("transport:bpm", { bpm: this.clock.getBpm() });
  }

  setScale(scale: ScaleId): void {
    this.patterns.setScale(scale);
    this.bus.emit("pattern:scale", { scale });
    this.bus.emit("ui:paramFocus", {
      module: "HARMONIC LOCK",
      label: "SCALE",
      valueText: scale.toUpperCase(),
    });
  }

  setMode(mode: GrooveModeId): void {
    this.patterns.setMode(mode);
    this.bus.emit("pattern:mode", { mode });
    this.bus.emit("ui:paramFocus", {
      module: "GROOVE MODE",
      label: "STYLE",
      valueText: mode.toUpperCase(),
    });
  }

  setLayerMode(layerMode: LayerModeId): void {
    this.patterns.setLayerMode(layerMode);
    if (layerMode === "off" && this.ctx) {
      this.synths.s2.allNotesOff(this.ctx.currentTime);
    }
    this.bus.emit("pattern:layer", { layerMode });
    this.bus.emit("ui:paramFocus", {
      module: "S2 LAYER",
      label: "MODE",
      valueText: layerMode.toUpperCase(),
    });
  }

  setChannelGain(channel: MixerChannelId, value: number): void {
    const clamped = Math.min(1.25, Math.max(0, value));
    this.channelGains[channel] = clamped;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;

    if (channel === "drums") {
      const target = this.muted.drums ? 0 : clamped;
      this.drumsGain?.gain.setTargetAtTime(target, t, 0.012);
      this.drumsKickGain?.gain.setTargetAtTime(target, t, 0.012);
    } else if (channel === "s1" && this.synthGains.s1) {
      this.synthGains.s1.gain.setTargetAtTime(
        this.muted.s1 ? 0 : clamped,
        t,
        0.012,
      );
    } else if (channel === "s2" && this.synthGains.s2) {
      this.synthGains.s2.gain.setTargetAtTime(
        this.muted.s2 ? 0 : clamped,
        t,
        0.012,
      );
    } else if (channel === "master" && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(clamped, t, 0.012);
    }
  }

  getChannelGain(channel: MixerChannelId): number {
    return this.channelGains[channel];
  }

  isChannelMuted(channel: "drums" | "s1" | "s2"): boolean {
    return this.muted[channel];
  }

  setChannelMute(channel: "drums" | "s1" | "s2", muted: boolean): void {
    this.muted[channel] = muted;
    this.bus.emit("mixer:mute", { channel, muted });

    if (!this.ctx) return;
    const t = this.ctx.currentTime;

    if (channel === "drums") {
      const target = muted ? 0 : this.channelGains.drums;
      this.drumsGain?.gain.setTargetAtTime(target, t, 0.01);
      this.drumsKickGain?.gain.setTargetAtTime(target, t, 0.01);
    } else if (channel === "s1" && this.synthGains.s1) {
      this.synthGains.s1.gain.setTargetAtTime(
        muted ? 0 : this.channelGains.s1,
        t,
        0.01,
      );
      if (muted) this.synths.s1.allNotesOff(t);
    } else if (channel === "s2" && this.synthGains.s2) {
      this.synthGains.s2.gain.setTargetAtTime(
        muted ? 0 : this.channelGains.s2,
        t,
        0.01,
      );
      if (muted) this.synths.s2.allNotesOff(t);
    }
  }

  isFxBypassed(): boolean {
    return this.fxBypassed;
  }

  setFxBypass(bypassed: boolean): void {
    this.fxBypassed = bypassed;
    this.fx.setBypass(bypassed);
  }

  captureScene(): SceneSnapshot {
    return {
      v: 2,
      bpm: this.clock.getBpm(),
      pattern: this.patterns.getState(),
      drums: {
        params: this.drums.getState(),
        voiceMutes: this.drums.getVoiceMutes(),
      },
      s1: {
        moduleId: this.synths.s1.id,
        params: this.synths.s1.getState(),
      },
      s2: {
        moduleId: this.synths.s2.id,
        params: this.synths.s2.getState(),
      },
      fx: {
        params: this.fx.getState(),
        bypassed: this.fxBypassed,
      },
      mixer: {
        gains: { ...this.channelGains },
        mutes: { ...this.muted },
      },
    };
  }

  async applyScene(scene: SceneSnapshot, label = "SCENE"): Promise<void> {
    this.clock.setBpm(scene.bpm);
    this.fx.setBpm(this.clock.getBpm());
    this.patterns.setState(scene.pattern);

    this.drums.setState(scene.drums.params);
    this.drums.setVoiceMutes(scene.drums.voiceMutes);

    const registeredIds = new Set(
      this.registry.getSynthList().map((entry) => entry.id),
    );
    for (const slot of ["s1", "s2"] as const) {
      const slotData = scene[slot];
      if (registeredIds.has(slotData.moduleId)) {
        await this.swapSynth(slot, slotData.moduleId);
      }
      this.synths[slot].setState(slotData.params);
    }

    this.fx.setState(scene.fx.params);
    this.setFxBypass(scene.fx.bypassed);

    for (const ch of ["drums", "s1", "s2", "master"] as const) {
      this.setChannelGain(ch, scene.mixer.gains[ch]);
    }
    for (const ch of ["drums", "s1", "s2"] as const) {
      this.setChannelMute(ch, scene.mixer.mutes[ch]);
    }

    this.bus.emit("pattern:seed", { seedLabel: this.patterns.getSeedLabel() });
    this.bus.emit("pattern:mode", { mode: this.patterns.getMode() });
    this.bus.emit("pattern:layer", {
      layerMode: this.patterns.getLayerMode(),
    });
    this.bus.emit("pattern:scale", { scale: this.patterns.getScale() });
    this.bus.emit("transport:bpm", { bpm: this.clock.getBpm() });
    this.bus.emit("scene:loaded", { label });
    this.bus.emit("ui:paramFocus", {
      module: "SCENES",
      label: "LOADED",
      valueText: label,
    });
  }

  triggerFxAction(actionId: string, active: boolean): void {
    if (!this.ctx) return;
    this.fx.triggerMomentary(actionId, active, this.ctx.currentTime);
  }

  newTrack(): string {
    const label = this.patterns.regenerate();
    this.bus.emit("pattern:seed", { seedLabel: label });
    this.bus.emit("ui:paramFocus", {
      module: "GENERATOR",
      label: "NEW SEED",
      valueText: label,
    });
    return label;
  }

  mutateDrums(): void {
    this.patterns.mutateDrums();
    this.bus.emit("ui:paramFocus", {
      module: "IND-DRUMS",
      label: "PATTERN",
      valueText: "MUTATED",
    });
  }

  mutateSynth(slot: SynthSlotId): void {
    if (slot === "s1") {
      this.patterns.mutateSynth();
    } else {
      this.patterns.mutateLead();
    }
    this.bus.emit("ui:paramFocus", {
      module: `${slot.toUpperCase()} // ${this.synths[slot].name}`,
      label: "SEQUENCE",
      valueText: "MUTATED",
    });
  }

  setMacro<K extends keyof MacroState>(key: K, value: number): void {
    this.patterns.setMacro(key, value);
    this.bus.emit("macro:change", { key, value });
  }

  getAnalyser(): AnalyserNode | null {
    return this.masterAnalyser;
  }

  getChannelLevels(): ChannelLevels {
    if (!this.clock.isRunning()) {
      return { drums: 0, s1: 0, s2: 0, master: 0 };
    }
    return {
      drums: this.readPeak(this.drumsAnalyser),
      s1: this.readPeak(this.synthAnalysers.s1),
      s2: this.readPeak(this.synthAnalysers.s2),
      master: this.readPeak(this.masterAnalyser),
    };
  }

  dispose(): void {
    this.clock.stop();
    if (this.initialized) {
      this.drums.dispose();
      this.synths.s1.dispose();
      this.synths.s2.dispose();
      this.fx.dispose();
    }
    if (this.ctx && this.ctx.state !== "closed") {
      void this.ctx.close();
    }
    this.ctx = null;
    this.initialized = false;
  }

  private readPeak(analyser: AnalyserNode | null): number {
    if (!analyser) return 0;
    analyser.getFloatTimeDomainData(this.meterBuf);
    let peak = 0;
    for (let i = 0; i < this.meterBuf.length; i++) {
      const a = Math.abs(this.meterBuf[i]);
      if (a > peak) peak = a;
    }
    return Math.min(1, peak);
  }

  private handleTick(tick: ClockTick): void {
    if (!this.muted.drums) {
      const triggers = this.patterns.getDrumTriggers(tick.step, tick.bar);
      for (const tr of triggers) {
        this.drums.triggerVoice(tr.voice, tr.velocity, tr.accent, tick.time);
      }
    }

    if (!this.muted.s1) {
      const s1Note = this.patterns.getSynthNote(
        tick.step,
        tick.bar,
        tick.stepDuration,
      );
      if (s1Note) {
        this.synths.s1.trigger(s1Note, tick.time);
      }
    }

    if (!this.muted.s2) {
      const s2Note = this.patterns.getLeadNote(
        tick.step,
        tick.bar,
        tick.stepDuration,
      );
      if (s2Note) {
        this.synths.s2.trigger(s2Note, tick.time);
      }
    }
  }
}
