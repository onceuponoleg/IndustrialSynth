import type {
  GrooveModeId,
  LayerModeId,
  MacroState,
  ScaleId,
  SynthSlotId,
} from "./types";

export interface BusEvents {
  "ui:paramFocus": { module: string; label: string; valueText: string };
  "transport:state": { playing: boolean };
  "transport:bpm": { bpm: number };
  "pattern:seed": { seedLabel: string };
  "pattern:scale": { scale: ScaleId };
  "pattern:mode": { mode: GrooveModeId };
  "pattern:layer": { layerMode: LayerModeId };
  "synth:change": { slot: SynthSlotId; moduleId: string; name: string };
  "mixer:mute": { channel: "drums" | "s1" | "s2"; muted: boolean };
  "macro:change": { key: keyof MacroState; value: number };
  "scene:loaded": { label: string };
}

type Listener<T> = (payload: T) => void;

export class EventBus {
  private readonly listeners = new Map<
    keyof BusEvents,
    Set<Listener<unknown>>
  >();

  on<K extends keyof BusEvents>(
    event: K,
    fn: Listener<BusEvents[K]>,
  ): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    const wrapped = fn as unknown as Listener<unknown>;
    set.add(wrapped);
    return () => {
      set?.delete(wrapped);
    };
  }

  emit<K extends keyof BusEvents>(event: K, payload: BusEvents[K]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const fn of set) {
      fn(payload);
    }
  }
}
