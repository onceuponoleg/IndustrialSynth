export type ParamCurve = "linear" | "exp" | "log" | "stepped";

export interface ParamDescriptor {
  readonly id: string;
  readonly label: string;
  readonly min: number;
  readonly max: number;
  readonly defaultValue: number;
  readonly curve: ParamCurve;
  readonly step?: number;
  readonly unit?: string;
  readonly bipolar?: boolean;
  readonly group?: string;
  readonly format?: (value: number) => string;
}

export interface ModulePreset {
  readonly id: string;
  readonly label: string;
  readonly values: Record<string, number>;
}

export type ModuleKind = "synth" | "drums" | "fx";

export interface AudioModule {
  readonly id: string;
  readonly name: string;
  readonly kind: ModuleKind;
  readonly params: readonly ParamDescriptor[];
  readonly presets?: readonly ModulePreset[];

  init(ctx: AudioContext): Promise<void> | void;
  getOutput(): AudioNode;

  setParam(id: string, value: number, time?: number): void;
  getParam(id: string): number;

  getState(): Record<string, number>;
  setState(state: Record<string, number>): void;

  dispose(): void;
}

export interface NoteEvent {
  midi: number;
  velocity: number;
  durationSec: number;
  accent: boolean;
  slide: boolean;
  timbreMod?: number;
}

export interface InstrumentModule extends AudioModule {
  readonly kind: "synth";
  trigger(note: NoteEvent, time: number): void;
  release?(time: number): void;
  allNotesOff(time: number): void;
}

export type DrumVoiceId = "kick" | "snare" | "hat" | "perc";

export interface DrumModule extends AudioModule {
  readonly kind: "drums";
  readonly voices: readonly DrumVoiceId[];
  getKickOutput?(): AudioNode;
  triggerVoice(
    voice: DrumVoiceId,
    velocity: number,
    accent: boolean,
    time: number,
  ): void;
  setVoiceMute(voice: DrumVoiceId, muted: boolean): void;
  isVoiceMuted(voice: DrumVoiceId): boolean;
  getVoiceMutes(): DrumVoiceId[];
  setVoiceMutes(voices: readonly DrumVoiceId[]): void;
}

export interface FxActionDescriptor {
  readonly id: string;
  readonly label: string;
}

export interface FxModule extends AudioModule {
  readonly kind: "fx";
  readonly momentaryActions: readonly FxActionDescriptor[];
  getInput(): AudioNode;
  getDryInput?(): AudioNode;
  setBypass(bypassed: boolean): void;
  setBpm(bpm: number): void;
  triggerMomentary(actionId: string, active: boolean, time: number): void;
}

export interface ClockTick {
  step: number;
  bar: number;
  time: number;
  stepDuration: number;
}

export interface MacroState {
  intensity: number;
  variation: number;
  fills: number;
}

export type ScaleId = "minor" | "phrygian" | "dorian" | "locrian";

export type GrooveModeId = "stahl" | "stamp" | "cyber" | "heavy";

export type LayerModeId = "off" | "stab" | "octave" | "pad";

export type SynthSlotId = "s1" | "s2";

export type MixerChannelId = "drums" | "s1" | "s2" | "master";

export type SceneSlotId = "A" | "B" | "C" | "D";

export interface PatternState {
  seed: number;
  mode: GrooveModeId;
  layerMode: LayerModeId;
  scale: ScaleId;
  drumMutation: number;
  synthMutation: number;
  leadMutation: number;
  macros: MacroState;
}

export interface SceneSnapshot {
  v: 2;
  bpm: number;
  pattern: PatternState;
  drums: {
    params: Record<string, number>;
    voiceMutes: DrumVoiceId[];
  };
  s1: {
    moduleId: string;
    params: Record<string, number>;
  };
  s2: {
    moduleId: string;
    params: Record<string, number>;
  };
  fx: {
    params: Record<string, number>;
    bypassed: boolean;
  };
  mixer: {
    gains: Record<MixerChannelId, number>;
    mutes: Record<"drums" | "s1" | "s2", boolean>;
  };
}
