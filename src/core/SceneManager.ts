import type {
  DrumVoiceId,
  GrooveModeId,
  LayerModeId,
  ScaleId,
  SceneSlotId,
  SceneSnapshot,
} from "./types";

export const SCENE_SLOTS: readonly SceneSlotId[] = ["A", "B", "C", "D"];

const STORAGE_KEY = "industrial-deck.scenes.v2";
const CODE_PREFIX = "IDK2:";

const VALID_MODES = new Set<GrooveModeId>(["stahl", "stamp", "cyber", "heavy"]);
const VALID_LAYERS = new Set<LayerModeId>(["off", "stab", "octave", "pad"]);
const VALID_SCALES = new Set<ScaleId>([
  "minor",
  "phrygian",
  "dorian",
  "locrian",
]);
const VALID_VOICES = new Set<DrumVoiceId>(["kick", "snare", "hat", "perc"]);

type SlotStore = Record<SceneSlotId, SceneSnapshot | null>;

function roundMap(src: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(src)) {
    out[k] = Math.round(v * 10000) / 10000;
  }
  return out;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isNumRecord(v: unknown): v is Record<string, number> {
  if (!isObject(v)) return false;
  return Object.values(v).every(
    (item) => typeof item === "number" && Number.isFinite(item),
  );
}

function numOr(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

export function validateSceneSnapshot(raw: unknown): SceneSnapshot | null {
  if (!isObject(raw) || raw.v !== 2) return null;
  if (
    !isObject(raw.pattern) ||
    !isObject(raw.pattern.macros) ||
    !isObject(raw.drums) ||
    !isObject(raw.s1) ||
    !isObject(raw.s2) ||
    !isObject(raw.fx) ||
    !isObject(raw.mixer) ||
    !isObject(raw.mixer.gains) ||
    !isObject(raw.mixer.mutes)
  ) {
    return null;
  }

  const mode = raw.pattern.mode as GrooveModeId;
  const layerMode = raw.pattern.layerMode as LayerModeId;
  const scale = raw.pattern.scale as ScaleId;
  if (
    !VALID_MODES.has(mode) ||
    !VALID_LAYERS.has(layerMode) ||
    !VALID_SCALES.has(scale)
  ) {
    return null;
  }
  if (
    typeof raw.s1.moduleId !== "string" ||
    typeof raw.s2.moduleId !== "string"
  ) {
    return null;
  }
  if (
    !isNumRecord(raw.drums.params) ||
    !isNumRecord(raw.s1.params) ||
    !isNumRecord(raw.s2.params) ||
    !isNumRecord(raw.fx.params)
  ) {
    return null;
  }

  const voiceMutes = Array.isArray(raw.drums.voiceMutes)
    ? raw.drums.voiceMutes.filter(
        (v): v is DrumVoiceId =>
          typeof v === "string" && VALID_VOICES.has(v as DrumVoiceId),
      )
    : [];

  return {
    v: 2,
    bpm: Math.min(200, Math.max(80, numOr(raw.bpm, 138))),
    pattern: {
      seed: Math.floor(numOr(raw.pattern.seed, 1)) >>> 0,
      mode,
      layerMode,
      scale,
      drumMutation: Math.max(0, Math.floor(numOr(raw.pattern.drumMutation, 0))),
      synthMutation: Math.max(
        0,
        Math.floor(numOr(raw.pattern.synthMutation, 0)),
      ),
      leadMutation: Math.max(0, Math.floor(numOr(raw.pattern.leadMutation, 0))),
      macros: {
        intensity: numOr(raw.pattern.macros.intensity, 0.55),
        variation: numOr(raw.pattern.macros.variation, 0.5),
        fills: numOr(raw.pattern.macros.fills, 0.5),
      },
    },
    drums: {
      params: raw.drums.params,
      voiceMutes,
    },
    s1: {
      moduleId: raw.s1.moduleId,
      params: raw.s1.params,
    },
    s2: {
      moduleId: raw.s2.moduleId,
      params: raw.s2.params,
    },
    fx: {
      params: raw.fx.params,
      bypassed: Boolean(raw.fx.bypassed),
    },
    mixer: {
      gains: {
        drums: numOr(raw.mixer.gains.drums, 0.78),
        s1: numOr(raw.mixer.gains.s1, 0.8),
        s2: numOr(raw.mixer.gains.s2, 0.58),
        master: numOr(raw.mixer.gains.master, 0.82),
      },
      mutes: {
        drums: Boolean(raw.mixer.mutes.drums),
        s1: Boolean(raw.mixer.mutes.s1),
        s2: Boolean(raw.mixer.mutes.s2),
      },
    },
  };
}

export function encodeSceneCode(scene: SceneSnapshot): string {
  const compact: SceneSnapshot = {
    v: 2,
    bpm: Math.round(scene.bpm),
    pattern: {
      ...scene.pattern,
      macros: {
        intensity: Math.round(scene.pattern.macros.intensity * 1000) / 1000,
        variation: Math.round(scene.pattern.macros.variation * 1000) / 1000,
        fills: Math.round(scene.pattern.macros.fills * 1000) / 1000,
      },
    },
    drums: {
      params: roundMap(scene.drums.params),
      voiceMutes: [...scene.drums.voiceMutes],
    },
    s1: {
      moduleId: scene.s1.moduleId,
      params: roundMap(scene.s1.params),
    },
    s2: {
      moduleId: scene.s2.moduleId,
      params: roundMap(scene.s2.params),
    },
    fx: {
      params: roundMap(scene.fx.params),
      bypassed: scene.fx.bypassed,
    },
    mixer: {
      gains: {
        drums: Math.round(scene.mixer.gains.drums * 1000) / 1000,
        s1: Math.round(scene.mixer.gains.s1 * 1000) / 1000,
        s2: Math.round(scene.mixer.gains.s2 * 1000) / 1000,
        master: Math.round(scene.mixer.gains.master * 1000) / 1000,
      },
      mutes: { ...scene.mixer.mutes },
    },
  };

  const json = JSON.stringify(compact);
  const b64 = btoa(json)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");

  return `${CODE_PREFIX}${b64}`;
}

export function decodeSceneCode(rawCode: string): SceneSnapshot | null {
  const trimmed = rawCode.trim();
  if (!trimmed.startsWith(CODE_PREFIX)) return null;

  try {
    const body = trimmed
      .slice(CODE_PREFIX.length)
      .replace(/-/g, "+")
      .replace(/_/g, "/");
    const pad = body.length % 4 === 0 ? "" : "=".repeat(4 - (body.length % 4));
    const json = atob(body + pad);
    const parsed: unknown = JSON.parse(json);
    return validateSceneSnapshot(parsed);
  } catch {
    return null;
  }
}

export class SceneManager {
  private readonly slots: SlotStore = {
    A: null,
    B: null,
    C: null,
    D: null,
  };
  private activeSlot: SceneSlotId | null = null;

  constructor() {
    this.loadFromStorage();
  }

  getActiveSlot(): SceneSlotId | null {
    return this.activeSlot;
  }

  setActiveSlot(slot: SceneSlotId | null): void {
    this.activeSlot = slot;
  }

  hasSlot(slot: SceneSlotId): boolean {
    return this.slots[slot] !== null;
  }

  getSlot(slot: SceneSlotId): SceneSnapshot | null {
    return this.slots[slot];
  }

  saveSlot(slot: SceneSlotId, snapshot: SceneSnapshot): void {
    this.slots[slot] = snapshot;
    this.activeSlot = slot;
    this.persist();
  }

  clearSlot(slot: SceneSlotId): void {
    this.slots[slot] = null;
    if (this.activeSlot === slot) {
      this.activeSlot = null;
    }
    this.persist();
  }

  private loadFromStorage(): void {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed: unknown = JSON.parse(raw);
      if (!isObject(parsed)) return;

      for (const slot of SCENE_SLOTS) {
        this.slots[slot] = validateSceneSnapshot(parsed[slot]);
      }
    } catch {
      // Ignore unavailable or corrupted localStorage
    }
  }

  private persist(): void {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.slots));
    } catch {
      // Ignore storage quota errors
    }
  }
}
