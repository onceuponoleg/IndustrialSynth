/// <reference types="vite/client" />
import "./styles/tokens.css";
import "./styles/rack.css";

import { AudioEngine, type MixerChannelId } from "./core/AudioEngine";
import { EventBus } from "./core/EventBus";
import { GROOVE_MODE_LIST } from "./core/generator/PatternEngine";
import { createDefaultRegistry } from "./core/ModuleRegistry";
import {
  decodeSceneCode,
  encodeSceneCode,
  SCENE_SLOTS,
  SceneManager,
} from "./core/SceneManager";
import { SCALE_LIST } from "./core/theory/scales";
import type {
  DrumVoiceId,
  GrooveModeId,
  InstrumentModule,
  LayerModeId,
  MacroState,
  ModulePreset,
  ParamDescriptor,
  ScaleId,
  SceneSlotId,
  SynthSlotId,
} from "./core/types";
import { IndustrialDrums } from "./modules/drums/industrial-drums/IndustrialDrums";
import { MasterFxRack } from "./modules/fx/master-rack/MasterFxRack";
import { DisplayCanvas } from "./ui/components/DisplayCanvas";
import { Knob } from "./ui/components/Knob";

const root = document.getElementById("app");
if (!root) {
  throw new Error("Root #app element not found");
}

const bus = new EventBus();
const drums = new IndustrialDrums();
const registry = createDefaultRegistry();
const fx = new MasterFxRack();
const engine = new AudioEngine(bus, drums, registry, fx);
const scenes = new SceneManager();

// UI control registries used to sync the panel when loading scenes
const drumKnobs = new Map<string, Knob>();
const drumMuteBtns = new Map<DrumVoiceId, HTMLButtonElement>();
const macroKnobsMap = new Map<keyof MacroState, Knob>();
const mixerKnobsMap = new Map<MixerChannelId, Knob>();
const mixerBtnsMap = new Map<MixerChannelId, HTMLButtonElement>();
const fxKnobsMap = new Map<string, Knob>();
const layerRoleBtns = new Map<LayerModeId, HTMLButtonElement>();

// ============================================================================
// TOP COMMAND BAR (TRANSPORT | STYLE & SEED | SCENES)
// ============================================================================
const topbar = document.createElement("header");
topbar.className = "topbar";

const topLeft = document.createElement("div");
topLeft.className = "topbar-section";

const brand = document.createElement("div");
brand.className = "brand";
brand.innerHTML =
  '<span class="brand-mark"></span><span>STAHLDECK <span class="brand-ver">// MK2</span></span>';

const playBtn = document.createElement("button");
playBtn.className = "rack-btn";
playBtn.innerHTML = '<span class="led"></span><span>PLAY</span>';
playBtn.addEventListener("click", () => {
  void engine.togglePlay();
});

bus.on("transport:state", ({ playing }) => {
  playBtn.classList.toggle("active", playing);
  const label = playBtn.querySelector("span:last-child");
  if (label) label.textContent = playing ? "STOP" : "PLAY";
});

const bpmWrap = document.createElement("div");
bpmWrap.className = "bpm-control";

const bpmKnob = new Knob({
  descriptor: {
    id: "master.bpm",
    label: "BPM",
    min: 115,
    max: 165,
    defaultValue: 138,
    curve: "stepped",
    step: 1,
    format: (v) => `${Math.round(v)}`,
  },
  initialValue: engine.clock.getBpm(),
  onChange: (value, formatted) => {
    engine.setBpm(value);
    bus.emit("ui:paramFocus", {
      module: "CLOCK",
      label: "TEMPO",
      valueText: `${formatted} BPM`,
    });
  },
});
bpmWrap.append(bpmKnob.element);
topLeft.append(brand, playBtn, bpmWrap);

const topCenter = document.createElement("div");
topCenter.className = "topbar-section";

const newTrackBtn = document.createElement("button");
newTrackBtn.className = "rack-btn";
newTrackBtn.textContent = "NEW TRACK";
newTrackBtn.title = "Generate a new seed for drums, riff, and progression";
newTrackBtn.addEventListener("click", () => {
  engine.newTrack();
});

const seedBadge = document.createElement("div");
seedBadge.className = "seed-badge";
seedBadge.textContent = `SEED ${engine.patterns.getSeedLabel()}`;

bus.on("pattern:seed", ({ seedLabel }) => {
  seedBadge.textContent = `SEED ${seedLabel}`;
});

const modeSelect = document.createElement("select");
modeSelect.className = "rack-select";
modeSelect.title = "Rhythm and riff style";
for (const m of GROOVE_MODE_LIST) {
  const opt = document.createElement("option");
  opt.value = m.id;
  opt.textContent = m.label;
  if (m.id === engine.patterns.getMode()) {
    opt.selected = true;
  }
  modeSelect.append(opt);
}
modeSelect.addEventListener("change", () => {
  engine.setMode(modeSelect.value as GrooveModeId);
});

const scaleSelect = document.createElement("select");
scaleSelect.className = "rack-select";
scaleSelect.title = "Harmonic Lock — scale for both synths";
for (const s of SCALE_LIST) {
  const opt = document.createElement("option");
  opt.value = s.id;
  opt.textContent = s.label;
  if (s.id === engine.patterns.getScale()) {
    opt.selected = true;
  }
  scaleSelect.append(opt);
}
scaleSelect.addEventListener("change", () => {
  engine.setScale(scaleSelect.value as ScaleId);
});

topCenter.append(newTrackBtn, seedBadge, modeSelect, scaleSelect);

// 4 scene slots A/B/C/D + STORE + CODE
const sceneBar = document.createElement("div");
sceneBar.className = "scene-bar";

const sceneLabel = document.createElement("span");
sceneLabel.className = "scene-label";
sceneLabel.textContent = "SCENES";
sceneBar.append(sceneLabel);

let storeArmed = false;
const sceneBtns = new Map<SceneSlotId, HTMLButtonElement>();

const storeBtn = document.createElement("button");
storeBtn.className = "scene-util-btn";
storeBtn.textContent = "STORE";
storeBtn.title = "Click STORE, then slot A-D (or Shift + click a slot)";

const codeBtn = document.createElement("button");
codeBtn.className = "scene-util-btn";
codeBtn.textContent = "CODE";
codeBtn.title = "Export and import the current scene code (IDK2)";

const refreshSceneButtons = (): void => {
  sceneBar.classList.toggle("armed", storeArmed);
  storeBtn.classList.toggle("armed", storeArmed);
  const active = scenes.getActiveSlot();

  for (const slot of SCENE_SLOTS) {
    const btn = sceneBtns.get(slot);
    if (!btn) continue;
    const filled = scenes.hasSlot(slot);
    btn.classList.toggle("filled", filled);
    btn.classList.toggle("active", active === slot);
    btn.title = filled
      ? `Slot ${slot}: click to load • Shift+click to overwrite • Right-click to clear`
      : `Slot ${slot} empty: STORE + ${slot} (or Shift+click)`;
  }
};

for (const slot of SCENE_SLOTS) {
  const btn = document.createElement("button");
  btn.className = "scene-btn";
  btn.textContent = slot;

  btn.addEventListener("click", (e) => {
    if (storeArmed || e.shiftKey) {
      scenes.saveSlot(slot, engine.captureScene());
      storeArmed = false;
      refreshSceneButtons();
      bus.emit("ui:paramFocus", {
        module: "SCENES",
        label: `SLOT ${slot}`,
        valueText: "SAVED",
      });
      return;
    }

    const saved = scenes.getSlot(slot);
    if (!saved) {
      bus.emit("ui:paramFocus", {
        module: "SCENES",
        label: `SLOT ${slot}`,
        valueText: "EMPTY (USE STORE)",
      });
      return;
    }

    scenes.setActiveSlot(slot);
    refreshSceneButtons();
    void engine.applyScene(saved, `SLOT ${slot}`);
  });

  btn.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    if (!scenes.hasSlot(slot)) return;
    scenes.clearSlot(slot);
    refreshSceneButtons();
    bus.emit("ui:paramFocus", {
      module: "SCENES",
      label: `SLOT ${slot}`,
      valueText: "CLEARED",
    });
  });

  sceneBtns.set(slot, btn);
  sceneBar.append(btn);
}

storeBtn.addEventListener("click", () => {
  storeArmed = !storeArmed;
  refreshSceneButtons();
  if (storeArmed) {
    bus.emit("ui:paramFocus", {
      module: "SCENES",
      label: "STORE ARMED",
      valueText: "PICK A / B / C / D",
    });
  }
});

const THEME_STORAGE_KEY = "stahldeck.theme.v1";

const applyTheme = (theme: "dark" | "light"): void => {
  if (theme === "light") {
    document.documentElement.dataset.theme = "light";
  } else {
    delete document.documentElement.dataset.theme;
  }
  themeBtn.textContent = theme === "light" ? "DARK" : "LIGHT";
  themeBtn.title =
    theme === "light"
      ? "Switch to dark steel"
      : "Switch to light aluminum";
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore unavailable localStorage
  }
};

const themeBtn = document.createElement("button");
themeBtn.className = "scene-util-btn theme-btn";
themeBtn.addEventListener("click", () => {
  const next =
    document.documentElement.dataset.theme === "light" ? "dark" : "light";
  applyTheme(next);
  bus.emit("ui:paramFocus", {
    module: "DISPLAY",
    label: "THEME",
    valueText: next === "light" ? "LIGHT STEEL" : "DARK STEEL",
  });
});

const savedTheme = (() => {
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY) === "light"
      ? "light"
      : "dark";
  } catch {
    return "dark";
  }
})();
applyTheme(savedTheme);

sceneBar.append(storeBtn, codeBtn, themeBtn);
refreshSceneButtons();

topbar.append(topLeft, topCenter, sceneBar);

// ============================================================================
// MAIN 2x3 RACK GRID
// ============================================================================
const rackGrid = document.createElement("main");
rackGrid.className = "rack-grid";

// --- [1,1] DRUM MACHINE (KICK 4-col on top + SNARE | HAT | PERC 3 strips below) ---
const drumsPanel = document.createElement("section");
drumsPanel.className = "rack-panel";

const drumsHeader = document.createElement("div");
drumsHeader.className = "panel-header";

const drumsTitle = document.createElement("strong");
drumsTitle.textContent = "DRUM MACHINE";

const drumsMutateBtn = document.createElement("button");
drumsMutateBtn.className = "action-btn";
drumsMutateBtn.textContent = "MUTATE";
drumsMutateBtn.title = "Change drum pattern";
drumsMutateBtn.addEventListener("click", () => {
  engine.mutateDrums();
});

drumsHeader.append(drumsTitle, drumsMutateBtn);

const createDrumMuteButton = (
  voice: DrumVoiceId,
  groupLabel: string,
): HTMLButtonElement => {
  const muteBtn = document.createElement("button");
  muteBtn.className = "mute-btn";
  muteBtn.textContent = "MUTE";
  muteBtn.addEventListener("click", () => {
    const nextMuted = !drums.isVoiceMuted(voice);
    drums.setVoiceMute(voice, nextMuted);
    muteBtn.classList.toggle("muted", nextMuted);
    bus.emit("ui:paramFocus", {
      module: "DRUMS",
      label: groupLabel,
      valueText: nextMuted ? "MUTED" : "ACTIVE",
    });
  });
  drumMuteBtns.set(voice, muteBtn);
  return muteBtn;
};

const drumLayout = document.createElement("div");
drumLayout.className = "drum-layout";

// Top block: KICK (full width, 4 equal slots)
const kickModule = document.createElement("div");
kickModule.className = "drum-module";

const kickHead = document.createElement("div");
kickHead.className = "drum-mod-head";
kickHead.innerHTML =
  '<span><span class="drum-mod-title">KICK</span><span class="drum-mod-tag">DRY BUS</span></span>';
kickHead.append(createDrumMuteButton("kick", "KICK"));

const kickKnobsGrid = document.createElement("div");
kickKnobsGrid.className = "kick-knobs-grid";

for (const param of drums.params.filter((p) => p.group === "KICK")) {
  const knob = new Knob({
    descriptor: param,
    initialValue: drums.getParam(param.id),
    onChange: (value, formatted) => {
      drums.setParam(param.id, value);
      bus.emit("ui:paramFocus", {
        module: "DRUMS",
        label: `KICK ${param.label}`,
        valueText: formatted,
      });
    },
  });
  drumKnobs.set(param.id, knob);
  kickKnobsGrid.append(knob.element);
}

kickModule.append(kickHead, kickKnobsGrid);

// Bottom block: 3 vertical strips SNARE | HAT | PERC with 2 knobs each
const drumSubGrid = document.createElement("div");
drumSubGrid.className = "drum-sub-grid";

const subVoices: readonly { id: DrumVoiceId; group: string }[] = [
  { id: "snare", group: "SNARE" },
  { id: "hat", group: "HAT" },
  { id: "perc", group: "PERC" },
];

for (const v of subVoices) {
  const mod = document.createElement("div");
  mod.className = "drum-module";

  const head = document.createElement("div");
  head.className = "drum-mod-head";
  const titleSpan = document.createElement("span");
  titleSpan.className = "drum-mod-title";
  titleSpan.textContent = v.group;
  head.append(titleSpan, createDrumMuteButton(v.id, v.group));

  const knobsCol = document.createElement("div");
  knobsCol.className = "strip-knobs";

  for (const param of drums.params.filter((p) => p.group === v.group)) {
    const knob = new Knob({
      descriptor: param,
      initialValue: drums.getParam(param.id),
      onChange: (value, formatted) => {
        drums.setParam(param.id, value);
        bus.emit("ui:paramFocus", {
          module: "DRUMS",
          label: `${v.group} ${param.label}`,
          valueText: formatted,
        });
      },
    });
    drumKnobs.set(param.id, knob);
    knobsCol.append(knob.element);
  }

  mod.append(head, knobsCol);
  drumSubGrid.append(mod);
}

drumLayout.append(kickModule, drumSubGrid);
drumsPanel.append(drumsHeader, drumLayout);

// --- [1,2] OSCILLOSCOPE ---
const displayPanel = document.createElement("section");
displayPanel.className = "rack-panel";
displayPanel.innerHTML = `
  <div class="panel-header">
    <strong>OSCILLOSCOPE</strong>
    <span>MASTER OUT // 60 FPS</span>
  </div>
`;
const display = new DisplayCanvas(engine);
displayPanel.append(display.element);

// --- [1,3] SYNTH DECK (S1 RIFF / S2 LAYER + 4x2 cell matrix) ---
const synthPanel = document.createElement("section");
synthPanel.className = "rack-panel";

let activeSlot: SynthSlotId = "s1";

const slotTabs = document.createElement("div");
slotTabs.className = "slot-tabs";

const tabElements: Record<
  SynthSlotId,
  { btn: HTMLButtonElement; engineSpan: HTMLSpanElement }
> = {
  s1: {
    btn: document.createElement("button"),
    engineSpan: document.createElement("span"),
  },
  s2: {
    btn: document.createElement("button"),
    engineSpan: document.createElement("span"),
  },
};

const synthControlsStrip = document.createElement("div");
synthControlsStrip.className = "synth-controls-strip";

const layerRoleBar = document.createElement("div");
layerRoleBar.className = "layer-role-bar";

const layerRoleLabel = document.createElement("span");
layerRoleLabel.className = "layer-role-label";
layerRoleLabel.textContent = "S2 MODE";
layerRoleBar.append(layerRoleLabel);

const layerRoleDefs: readonly {
  id: LayerModeId;
  label: string;
  tip: string;
}[] = [
  { id: "off", label: "OFF", tip: "Mute the second layer S2" },
  { id: "stab", label: "STAB", tip: "Chord hits on the bar root" },
  { id: "octave", label: "OCT", tip: "Double the S1 riff one octave up" },
  { id: "pad", label: "PAD", tip: "Sustained cold pad following the harmony" },
];

const refreshLayerRoleUi = (): void => {
  const mode = engine.patterns.getLayerMode();
  for (const [id, btn] of layerRoleBtns) {
    btn.classList.toggle("active", id === mode);
  }
  tabElements.s2.btn.classList.toggle("off", mode === "off");
};

for (const role of layerRoleDefs) {
  const btn = document.createElement("button");
  btn.className = role.id === "off" ? "role-btn role-off" : "role-btn";
  btn.textContent = role.label;
  btn.title = role.tip;
  btn.addEventListener("click", () => {
    engine.setLayerMode(role.id);
    refreshLayerRoleUi();
  });
  layerRoleBtns.set(role.id, btn);
  layerRoleBar.append(btn);
}

const synthToolbar = document.createElement("div");
synthToolbar.className = "synth-toolbar";

const synthSelect = document.createElement("select");
synthSelect.className = "rack-select synth-select";
synthSelect.title = "Synth engine for the selected slot";
for (const entry of engine.getAvailableSynths()) {
  const opt = document.createElement("option");
  opt.value = entry.id;
  opt.textContent = entry.label;
  synthSelect.append(opt);
}
synthSelect.addEventListener("change", () => {
  void engine.swapSynth(activeSlot, synthSelect.value);
});

const synthMutateBtn = document.createElement("button");
synthMutateBtn.className = "action-btn";
synthMutateBtn.textContent = "MUT RIFF";
synthMutateBtn.title = "Change pattern for the selected slot";
synthMutateBtn.addEventListener("click", () => {
  engine.mutateSynth(activeSlot);
});

synthToolbar.append(synthSelect, synthMutateBtn);

const presetBar = document.createElement("div");
presetBar.className = "preset-bar";

synthControlsStrip.append(layerRoleBar, synthToolbar, presetBar);

const synthKnobsGrid = document.createElement("div");
synthKnobsGrid.className = "synth-knobs-grid";

const activeSynthKnobs = new Map<string, Knob>();
const activePresetBtns = new Map<string, HTMLButtonElement>();

const matchesPreset = (
  currentSynth: InstrumentModule,
  preset: ModulePreset,
): boolean => {
  for (const [paramId, target] of Object.entries(preset.values)) {
    const actual = currentSynth.getParam(paramId);
    const tol = Math.max(0.005, Math.abs(target) * 0.005);
    if (Math.abs(actual - target) > tol) return false;
  }
  return true;
};

const refreshPresetHighlight = (currentSynth: InstrumentModule): void => {
  const presets = currentSynth.presets ?? [];
  for (const preset of presets) {
    const btn = activePresetBtns.get(preset.id);
    if (!btn) continue;
    btn.classList.toggle("active", matchesPreset(currentSynth, preset));
  }
};

const renderSynthSlot = (slot: SynthSlotId): void => {
  activeSlot = slot;
  const currentSynth: InstrumentModule = engine.getSynth(slot);

  tabElements.s1.btn.classList.toggle("selected", slot === "s1");
  tabElements.s2.btn.classList.toggle("selected", slot === "s2");
  synthSelect.value = currentSynth.id;
  synthMutateBtn.textContent = slot === "s1" ? "MUT RIFF" : "MUT S2";

  activePresetBtns.clear();
  const presetNodes: HTMLElement[] = [];
  const presets = currentSynth.presets ?? [];
  presetBar.style.display = presets.length > 0 ? "grid" : "none";

  for (const preset of presets) {
    const btn = document.createElement("button");
    btn.className = "preset-btn";
    btn.textContent = preset.label;
    btn.title = `Apply preset ${preset.label}`;
    btn.addEventListener("click", () => {
      currentSynth.setState(preset.values);
      for (const [paramId, knob] of activeSynthKnobs) {
        knob.setValue(currentSynth.getParam(paramId), false);
      }
      refreshPresetHighlight(currentSynth);
      bus.emit("ui:paramFocus", {
        module: `${slot.toUpperCase()} // ${currentSynth.name}`,
        label: "PRESET",
        valueText: preset.label,
      });
    });
    activePresetBtns.set(preset.id, btn);
    presetNodes.push(btn);
  }
  presetBar.replaceChildren(...presetNodes);

  activeSynthKnobs.clear();
  const nodes: HTMLElement[] = [];
  for (const param of currentSynth.params) {
    const knob = new Knob({
      descriptor: param,
      initialValue: currentSynth.getParam(param.id),
      onChange: (value, formatted) => {
        currentSynth.setParam(param.id, value);
        refreshPresetHighlight(currentSynth);
        bus.emit("ui:paramFocus", {
          module: `${slot.toUpperCase()} // ${currentSynth.name}`,
          label: param.label,
          valueText: formatted,
        });
      },
    });
    activeSynthKnobs.set(param.id, knob);
    nodes.push(knob.element);
  }
  synthKnobsGrid.replaceChildren(...nodes);
  refreshPresetHighlight(currentSynth);
};

for (const slot of ["s1", "s2"] as const) {
  const { btn, engineSpan } = tabElements[slot];
  btn.className = "slot-tab";

  const left = document.createElement("span");
  left.style.display = "inline-flex";
  left.style.alignItems = "center";
  left.style.gap = "6px";

  const led = document.createElement("span");
  led.className = "tab-led";

  const label = document.createElement("span");
  label.textContent = slot === "s1" ? "S1 RIFF" : "S2 LAYER";

  left.append(led, label);

  engineSpan.className = "tab-engine";
  engineSpan.textContent = engine.getSynth(slot).name;

  btn.append(left, engineSpan);
  btn.addEventListener("click", () => {
    renderSynthSlot(slot);
  });

  slotTabs.append(btn);
}

renderSynthSlot("s1");
refreshLayerRoleUi();

bus.on("synth:change", ({ slot, name }) => {
  tabElements[slot].engineSpan.textContent = name;
  if (slot === activeSlot) {
    renderSynthSlot(slot);
  }
});

bus.on("pattern:layer", () => {
  refreshLayerRoleUi();
});

bus.on("mixer:mute", ({ channel, muted }) => {
  if (channel === "s1" || channel === "s2") {
    tabElements[channel].btn.classList.toggle("muted", muted);
  }
});

synthPanel.append(slotTabs, synthControlsStrip, synthKnobsGrid);

// --- [2,1] GROOVE ENGINE (3 large macro encoders with range labels) ---
const groovePanel = document.createElement("section");
groovePanel.className = "rack-panel";
groovePanel.innerHTML = `
  <div class="panel-header">
    <strong>GROOVE ENGINE</strong>
    <span>ARRANGEMENT MACROS</span>
  </div>
`;

const grooveMacros = document.createElement("div");
grooveMacros.className = "groove-macros";

const currentMacros = engine.patterns.getMacros();
const macroDefs: readonly {
  key: keyof MacroState;
  minLabel: string;
  maxLabel: string;
  desc: ParamDescriptor;
}[] = [
  {
    key: "intensity",
    minLabel: "VERSE",
    maxLabel: "CHORUS",
    desc: {
      id: "macro.intensity",
      label: "INTENSITY",
      min: 0,
      max: 1,
      defaultValue: currentMacros.intensity,
      curve: "linear",
      format: (v) => `${Math.round(v * 100)}%`,
    },
  },
  {
    key: "variation",
    minLabel: "CHUG",
    maxLabel: "MELODY",
    desc: {
      id: "macro.variation",
      label: "VARIATION",
      min: 0,
      max: 1,
      defaultValue: currentMacros.variation,
      curve: "linear",
      format: (v) => `${Math.round(v * 100)}%`,
    },
  },
  {
    key: "fills",
    minLabel: "LOOP",
    maxLabel: "B4 FILL",
    desc: {
      id: "macro.fills",
      label: "FILLS",
      min: 0,
      max: 1,
      defaultValue: currentMacros.fills,
      curve: "linear",
      format: (v) => (v < 0.1 ? "OFF" : `${Math.round(v * 100)}%`),
    },
  },
];

for (const m of macroDefs) {
  const cell = document.createElement("div");
  cell.className = "macro-cell";

  const knob = new Knob({
    descriptor: m.desc,
    initialValue: currentMacros[m.key],
    onChange: (value, formatted) => {
      engine.setMacro(m.key, value);
      bus.emit("ui:paramFocus", {
        module: "GROOVE",
        label: m.desc.label,
        valueText: formatted,
      });
    },
  });
  macroKnobsMap.set(m.key, knob);

  const scale = document.createElement("div");
  scale.className = "macro-scale";
  scale.innerHTML = `<span>${m.minLabel}</span><span>${m.maxLabel}</span>`;

  cell.append(knob.element, scale);
  grooveMacros.append(cell);
}

groovePanel.append(grooveMacros);

// --- [2,2] MIXER (4 channels with headers and full-height segmented VU meters) ---
const mixerPanel = document.createElement("section");
mixerPanel.className = "rack-panel";
mixerPanel.innerHTML = `
  <div class="panel-header">
    <strong>MIXER</strong>
    <span>LEVELS &amp; KILL</span>
  </div>
`;

const mixerChannels = document.createElement("div");
mixerChannels.className = "mixer-channels";

const meterFills: Record<MixerChannelId, HTMLDivElement> = {
  drums: document.createElement("div"),
  s1: document.createElement("div"),
  s2: document.createElement("div"),
  master: document.createElement("div"),
};

const mixerDefs: readonly {
  id: MixerChannelId;
  label: string;
  buttonLabel: string;
}[] = [
  { id: "drums", label: "DRUMS", buttonLabel: "MUTE" },
  { id: "s1", label: "S1 RIFF", buttonLabel: "MUTE" },
  { id: "s2", label: "S2 LAYER", buttonLabel: "MUTE" },
  { id: "master", label: "MASTER", buttonLabel: "FX BYP" },
];

for (const ch of mixerDefs) {
  const strip = document.createElement("div");
  strip.className = "mixer-strip";

  const head = document.createElement("div");
  head.className = "strip-head";
  head.textContent = ch.label;

  const mid = document.createElement("div");
  mid.className = "mixer-mid";

  const knob = new Knob({
    descriptor: {
      id: `mixer.${ch.id}`,
      label: ch.label,
      min: 0,
      max: 1.25,
      defaultValue: engine.getChannelGain(ch.id),
      curve: "linear",
      format: (v) => `${Math.round(v * 100)}%`,
    },
    initialValue: engine.getChannelGain(ch.id),
    onChange: (value, formatted) => {
      engine.setChannelGain(ch.id, value);
      bus.emit("ui:paramFocus", {
        module: "MIXER",
        label: ch.label,
        valueText: formatted,
      });
    },
  });
  mixerKnobsMap.set(ch.id, knob);

  const vuTrack = document.createElement("div");
  vuTrack.className = "vu-track";
  const fill = meterFills[ch.id];
  fill.className = "vu-fill";
  vuTrack.append(fill);

  mid.append(knob.element, vuTrack);

  const foot = document.createElement("div");
  foot.className = "mixer-foot";

  const btn = document.createElement("button");
  btn.className = "mute-btn";
  btn.textContent = ch.buttonLabel;
  btn.addEventListener("click", () => {
    if (ch.id === "drums" || ch.id === "s1" || ch.id === "s2") {
      const nextMuted = !engine.isChannelMuted(ch.id);
      engine.setChannelMute(ch.id, nextMuted);
      btn.classList.toggle("muted", nextMuted);
      bus.emit("ui:paramFocus", {
        module: "MIXER",
        label: ch.label,
        valueText: nextMuted ? ch.buttonLabel : "ACTIVE",
      });
    } else {
      const nextByp = !engine.isFxBypassed();
      engine.setFxBypass(nextByp);
      btn.classList.toggle("muted", nextByp);
      bus.emit("ui:paramFocus", {
        module: "MIXER",
        label: ch.label,
        valueText: nextByp ? ch.buttonLabel : "ACTIVE",
      });
    }
  });
  mixerBtnsMap.set(ch.id, btn);
  foot.append(btn);

  strip.append(head, mid, foot);
  mixerChannels.append(strip);
}

mixerPanel.append(mixerChannels);

// --- [2,3] MASTER FX & GLITCH ---
const fxPanel = document.createElement("section");
fxPanel.className = "rack-panel";
fxPanel.innerHTML = `
  <div class="panel-header">
    <strong>MASTER FX &amp; GLITCH</strong>
    <span>DRY KICK // LIVE PADS</span>
  </div>
`;

const fxBody = document.createElement("div");
fxBody.className = "fx-body";

const fxKnobs = document.createElement("div");
fxKnobs.className = "fx-knobs";

for (const param of fx.params) {
  const knob = new Knob({
    descriptor: param,
    initialValue: fx.getParam(param.id),
    onChange: (value, formatted) => {
      fx.setParam(param.id, value);
      bus.emit("ui:paramFocus", {
        module: "MASTER FX",
        label: param.label,
        valueText: formatted,
      });
    },
  });
  fxKnobsMap.set(param.id, knob);
  fxKnobs.append(knob.element);
}

const glitchPads = document.createElement("div");
glitchPads.className = "glitch-pads";

for (const action of fx.momentaryActions) {
  const pad = document.createElement("button");
  pad.className =
    action.id === "tape_stop" ? "glitch-pad stop-pad" : "glitch-pad";
  pad.textContent = action.label;

  const engage = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    pad.setPointerCapture(e.pointerId);
    pad.classList.add("held");
    engine.triggerFxAction(action.id, true);
    bus.emit("ui:paramFocus", {
      module: "GLITCH",
      label: action.label,
      valueText: "HOLD",
    });
  };

  const release = (e: PointerEvent): void => {
    if (!pad.classList.contains("held")) return;
    if (pad.hasPointerCapture(e.pointerId)) {
      pad.releasePointerCapture(e.pointerId);
    }
    pad.classList.remove("held");
    engine.triggerFxAction(action.id, false);
  };

  pad.addEventListener("pointerdown", engage);
  pad.addEventListener("pointerup", release);
  pad.addEventListener("pointercancel", release);

  glitchPads.append(pad);
}

fxBody.append(fxKnobs, glitchPads);
fxPanel.append(fxBody);

// ============================================================================
// SCENE CODE MODAL (IDK2)
// ============================================================================
const codeBackdrop = document.createElement("div");
codeBackdrop.className = "code-modal-backdrop";

const codeModal = document.createElement("div");
codeModal.className = "code-modal";

const codeHeader = document.createElement("div");
codeHeader.className = "panel-header";
codeHeader.innerHTML = "<strong>SCENE CODE // EXPORT &amp; IMPORT</strong>";

const closeModalBtn = document.createElement("button");
closeModalBtn.className = "mute-btn";
closeModalBtn.textContent = "ESC";
codeHeader.append(closeModalBtn);

const codeTextarea = document.createElement("textarea");
codeTextarea.className = "code-textarea";
codeTextarea.spellcheck = false;
codeTextarea.placeholder = "Paste an IDK2:... scene code and click IMPORT";

const codeFooter = document.createElement("div");
codeFooter.className = "code-modal-footer";

const codeStatus = document.createElement("span");
codeStatus.className = "code-status";

const codeButtons = document.createElement("div");
codeButtons.className = "panel-actions";

const copyCodeBtn = document.createElement("button");
copyCodeBtn.className = "rack-btn";
copyCodeBtn.textContent = "COPY";

const importCodeBtn = document.createElement("button");
importCodeBtn.className = "rack-btn";
importCodeBtn.textContent = "IMPORT";

codeButtons.append(copyCodeBtn, importCodeBtn);
codeFooter.append(codeStatus, codeButtons);
codeModal.append(codeHeader, codeTextarea, codeFooter);
codeBackdrop.append(codeModal);

const openCodeModal = (): void => {
  codeTextarea.value = encodeSceneCode(engine.captureScene());
  codeStatus.className = "code-status";
  codeStatus.textContent = "Current scene encoded";
  codeBackdrop.classList.add("open");
  codeTextarea.focus();
  codeTextarea.select();
};

const closeCodeModal = (): void => {
  codeBackdrop.classList.remove("open");
};

codeBtn.addEventListener("click", openCodeModal);
closeModalBtn.addEventListener("click", closeCodeModal);
codeBackdrop.addEventListener("click", (e) => {
  if (e.target === codeBackdrop) closeCodeModal();
});

copyCodeBtn.addEventListener("click", () => {
  const text = codeTextarea.value.trim();
  if (!text) return;
  void navigator.clipboard
    .writeText(text)
    .then(() => {
      codeStatus.className = "code-status ok";
      codeStatus.textContent = "Code copied to clipboard";
    })
    .catch(() => {
      codeTextarea.select();
      codeStatus.className = "code-status";
      codeStatus.textContent = "Selected — press Ctrl+C";
    });
});

importCodeBtn.addEventListener("click", () => {
  const decoded = decodeSceneCode(codeTextarea.value);
  if (!decoded) {
    codeStatus.className = "code-status error";
    codeStatus.textContent = "Invalid code format (requires IDK2: prefix)";
    return;
  }

  scenes.setActiveSlot(null);
  refreshSceneButtons();
  void engine.applyScene(decoded, "CODE IMPORT").then(() => {
    closeCodeModal();
  });
});

// ============================================================================
// PANEL SYNC ON SCENE LOAD
// ============================================================================
const syncUiFromEngine = (): void => {
  seedBadge.textContent = `SEED ${engine.patterns.getSeedLabel()}`;
  modeSelect.value = engine.patterns.getMode();
  scaleSelect.value = engine.patterns.getScale();
  bpmKnob.setValue(engine.clock.getBpm(), false);
  refreshLayerRoleUi();

  for (const [id, knob] of drumKnobs) {
    knob.setValue(drums.getParam(id), false);
  }
  for (const [voice, btn] of drumMuteBtns) {
    btn.classList.toggle("muted", drums.isVoiceMuted(voice));
  }

  const macros = engine.patterns.getMacros();
  for (const [key, knob] of macroKnobsMap) {
    knob.setValue(macros[key], false);
  }

  for (const [ch, knob] of mixerKnobsMap) {
    knob.setValue(engine.getChannelGain(ch), false);
  }
  for (const ch of ["drums", "s1", "s2"] as const) {
    mixerBtnsMap.get(ch)?.classList.toggle("muted", engine.isChannelMuted(ch));
  }
  mixerBtnsMap.get("master")?.classList.toggle("muted", engine.isFxBypassed());

  for (const [id, knob] of fxKnobsMap) {
    knob.setValue(fx.getParam(id), false);
  }

  for (const slot of ["s1", "s2"] as const) {
    tabElements[slot].engineSpan.textContent = engine.getSynth(slot).name;
    tabElements[slot].btn.classList.toggle(
      "muted",
      engine.isChannelMuted(slot),
    );
  }
  renderSynthSlot(activeSlot);
};

bus.on("scene:loaded", () => {
  syncUiFromEngine();
});

rackGrid.append(
  drumsPanel,
  displayPanel,
  synthPanel,
  groovePanel,
  mixerPanel,
  fxPanel,
);
root.replaceChildren(topbar, rackGrid, codeBackdrop);

// Live mixer VU meter update loop
let meterRafId = 0;
const updateMeters = (): void => {
  const lv = engine.getChannelLevels();
  meterFills.drums.style.height = `${Math.round(lv.drums * 100)}%`;
  meterFills.s1.style.height = `${Math.round(lv.s1 * 100)}%`;
  meterFills.s2.style.height = `${Math.round(lv.s2 * 100)}%`;
  meterFills.master.style.height = `${Math.round(lv.master * 100)}%`;
  meterRafId = requestAnimationFrame(updateMeters);
};
meterRafId = requestAnimationFrame(updateMeters);

const onKeyDown = (e: KeyboardEvent): void => {
  if (e.code === "Escape" && codeBackdrop.classList.contains("open")) {
    closeCodeModal();
    return;
  }

  const target = e.target;
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  ) {
    return;
  }

  if (e.code === "Space") {
    e.preventDefault();
    void engine.togglePlay();
  }
};
window.addEventListener("keydown", onKeyDown);

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    cancelAnimationFrame(meterRafId);
    window.removeEventListener("keydown", onKeyDown);
    display.dispose();
    engine.dispose();
  });
}
