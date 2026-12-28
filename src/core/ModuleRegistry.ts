import type { InstrumentModule } from "./types";
import { AcidFmSynth } from "../modules/synths/acid-fm/AcidFmSynth";
import { ChipArpSynth } from "../modules/synths/chip-arp/ChipArpSynth";
import { MetalStabSynth } from "../modules/synths/metal-stab/MetalStabSynth";

export interface SynthEntry {
  readonly id: string;
  readonly label: string;
  readonly create: () => InstrumentModule;
}

export class ModuleRegistry {
  private readonly synths = new Map<string, SynthEntry>();

  registerSynth(entry: SynthEntry): void {
    this.synths.set(entry.id, entry);
  }

  getSynthList(): readonly SynthEntry[] {
    return Array.from(this.synths.values());
  }

  createSynth(id: string): InstrumentModule {
    const entry = this.synths.get(id);
    if (!entry) {
      throw new Error(`Synth module not registered: ${id}`);
    }
    return entry.create();
  }
}

export function createDefaultRegistry(): ModuleRegistry {
  const registry = new ModuleRegistry();

  registry.registerSynth({
    id: "synth.acid-fm-v1",
    label: "STAHL BASS",
    create: () => new AcidFmSynth(),
  });

  registry.registerSynth({
    id: "synth.chip-arp-v1",
    label: "CYBER 8-BIT",
    create: () => new ChipArpSynth(),
  });

  registry.registerSynth({
    id: "synth.metal-stab-v1",
    label: "IRON CHORD",
    create: () => new MetalStabSynth(),
  });

  return registry;
}
