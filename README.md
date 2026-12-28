# STAHLDECK // MK2

[![Deploy to GitHub Pages](https://github.com/onceuponoleg/IndustrialSynth/actions/workflows/deploy.yml/badge.svg)](https://github.com/onceuponoleg/IndustrialSynth/actions/workflows/deploy.yml)
[![CI Check](https://github.com/onceuponoleg/IndustrialSynth/actions/workflows/ci.yml/badge.svg)](https://github.com/onceuponoleg/IndustrialSynth/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

A procedural, browser-based industrial techno groovebox built with **Vite**, **TypeScript**, and the **Web Audio API** — zero UI frameworks and zero audio samples.

![StahlDeck preview](images/preview.png)

## Live Demo

**[Launch STAHLDECK // MK2](https://onceuponoleg.github.io/IndustrialSynth/)**

No installation required — open the link in any modern desktop browser (Chrome, Edge, Firefox), press **PLAY** (or `Space`), and start shaping the groove.

## Quick Start (for Listeners & Performers)

1. Press **PLAY** (or `Space`) to start the clock.
2. Pick a **Groove Mode** (`STAHL / NDH`, `RIFF / STAMP`, `CYBER 8-BIT`, `HEAVY / HALF`) and a **Harmonic Lock** scale (`MINOR`, `PHRYGIAN`, `DORIAN`, `LOCRIAN`).
3. Hit **NEW TRACK** to generate a deterministic seed (`#XXXX`), or click **MUTATE** / **MUT RIFF** / **MUT S2** to evolve drums and synths independently.
4. Shape the arrangement live with **GROOVE ENGINE** (`INTENSITY`, `VARIATION`, `FILLS`) and hold the **MASTER FX & GLITCH** pads (`STUT 1/4`, `STUT 1/8`, `STUT 1/16`, `TAPE STOP`).
5. Save up to four song sections into **SCENES** `A`–`D` (`STORE` → slot) or share snapshots via **CODE** (`IDK2:...`).

## Features

- **4-Voice Procedural Drum Machine (`IND-DRUMS MK1`):**
  - **Kick** (routed to a dedicated `DRY BUS` bypassing `CRUSH` and `SPACE`): `TUNE`, `DECAY`, `DRIVE`, and optional sidechain-ducked `RUMBLE`.
  - **Snare** (`TONE`, `DECAY`), **8-bit LFSR Hi-Hat** (`DECAY`, `GRIT`), and **FM Metal Perc** (`CLANG`, `GRIND`), each with independent `MUTE`.
- **Dual Hot-Swappable Synth Deck (`S1 RIFF` / `S2 LAYER`):** Switch engines live without stopping playback via `ModuleRegistry`, preserving knob states per engine and slot. Each engine includes 4 built-in presets:
  - `STAHL BASS` (`synth.acid-fm-v1`): `EBM PUNCH`, `SUB ROLL`, `ACID CUT`, `STEEL SAW`
  - `CYBER 8-BIT` (`synth.chip-arp-v1`): `CYBER LEAD`, `PULSE RIFF`, `DARK 5TH`, `STEEL 8B`
  - `IRON CHORD` (`synth.metal-stab-v1`): `STAHL 5TH`, `COLD MIN`, `ICE BRASS`, `DARK SUS2`
- **Deterministic Pattern Engine:** Seeded Mulberry32 PRNG (`#XXXX` hex seed) with 4-bar phrasing (`A1 → A2 → A3 → B4`) and independent layer mutation.
- **S2 Layer Modes:** `OFF`, `STAB`, `OCT`, `PAD`.
- **4-Channel Mixer:** Gain knobs, segmented peak VU meters, and kill switches for `DRUMS`, `S1 RIFF`, `S2 LAYER`, and `MASTER` (`FX BYP`).
- **Master FX & Glitch Rack (`MASTER FX & GLITCH`):**
  - Inline `AudioWorklet` processors (`crush-processor`, `stutter-processor`) loaded via `Blob` URL inside `MasterFxRack.ts`
  - Controls: bipolar `DJ FILTER`, `DRIVE`, `CRUSH` (above 300 Hz crossover), `SPACE` (steel hall reverb + dotted-eighth ping-pong delay above 220 Hz)
  - Momentary live pads: `STUT 1/4`, `STUT 1/8`, `STUT 1/16`, `TAPE STOP`
- **Scene Slots (`A` / `B` / `C` / `D`):** Live snapshot switching with `localStorage` persistence (`industrial-deck.scenes.v2`) and shareable `IDK2:` scene codes.
- **60 FPS Oscilloscope & Dual Themes:** Zero-crossing stabilized waveform display with transient parameter readouts and phrase/step indicators, plus **Dark Steel** and **Light Aluminum** themes (`stahldeck.theme.v1`).

## Signal Flow

```text
Kick (DRY BUS) ─────────────────────────────────────┐
Top Drums (Snare / Hat / Perc) ─┐                   │
S1 RIFF (Synth Slot) ───────────┼─> preFxBus ─> CRUSH (AudioWorklet, >300 Hz)
S2 LAYER (Synth Slot) ──────────┘                   │
                                    ┌───────────────┴─> SPACE (Reverb + Delay, >220 Hz)
                                    v               │
                                 mixBus <───────────┘
                                    │
                                    v
                   STUTTER / TAPE STOP (AudioWorklet)
                                    │
                                    v
                     DJ FILTER ─> DRIVE ─> MASTER GAIN ─> Safety Limiter ─> Analyser ─> Output
```

_(When `FX BYP` is enabled, both `preFxBus` and the dry kick bus bypass processing and feed the output directly.)_

## Controls

| Control                                    | Action                                           |
| ------------------------------------------ | ------------------------------------------------ |
| `PLAY` / `STOP` or `Space`                 | Start / stop transport                           |
| Drag knob left / right (or scroll wheel)   | Adjust parameter                                 |
| `Shift` + drag (or `Shift` + scroll wheel) | Fine adjustment                                  |
| Double-click knob                          | Reset parameter to default                       |
| Click scene `A`–`D`                        | Recall saved scene without stopping playback     |
| `STORE` → `A`–`D` (or `Shift` + click)     | Save current state to slot                       |
| Right-click scene `A`–`D`                  | Clear slot                                       |
| `CODE`                                     | Open export/import modal for `IDK2:` scene codes |
| `Esc`                                      | Close scene code modal                           |
| `LIGHT` / `DARK`                           | Toggle Light Aluminum / Dark Steel theme         |

## Project Structure

```text
.
├── .github/
│   ├── CODEOWNERS
│   ├── PULL_REQUEST_TEMPLATE.md
│   ├── ISSUE_TEMPLATE/
│   │   ├── bug_report.yml
│   │   ├── feature_request.yml
│   │   └── config.yml
│   └── workflows/
│       ├── ci.yml            # Runs type-check, build & hygiene checks on PRs to main
│       └── deploy.yml        # Builds & deploys dist/ to GitHub Pages on main
├── public/
│   ├── favicon.ico
│   └── favicon.svg
├── index.html
├── LICENSE
├── CONTRIBUTING.md
├── package.json
├── tsconfig.json
├── vite.config.ts            # Relative base ('./') for GitHub Pages
└── src/
    ├── main.ts               # App bootstrap, rack layout, scene modal, HMR cleanup
    ├── styles/
    │   ├── tokens.css        # Dark Steel & Light Aluminum CSS variables
    │   └── rack.css          # Fixed 2x3 rack CSS Grid layout
    ├── core/
    │   ├── AudioEngine.ts    # AudioContext, routing, hot-swapping, mixer, scenes
    │   ├── ClockScheduler.ts # Lookahead 16th-note scheduler & visual step queue
    │   ├── EventBus.ts       # Typed pub/sub event bus
    │   ├── ModuleRegistry.ts # Registered synth engines
    │   ├── SceneManager.ts   # Scene validation, localStorage & IDK2: codec
    │   ├── types.ts          # Shared TypeScript contracts
    │   ├── generator/
    │   │   ├── PatternEngine.ts  # Groove modes, 4-bar phrasing, macros, mutations
    │   │   └── euclidean.ts      # Euclidean rhythm utility
    │   └── theory/
    │       ├── prng.ts       # Seeded Mulberry32 PRNG
    │       └── scales.ts     # Harmonic Lock scales & MIDI/Hz conversion
    ├── dsp/
    │   ├── curves.ts         # Soft-saturation WaveShaper curve
    │   └── noise.ts          # White & 15-bit LFSR noise buffers
    ├── modules/
    │   ├── drums/industrial-drums/IndustrialDrums.ts
    │   ├── synths/
    │   │   ├── acid-fm/AcidFmSynth.ts
    │   │   ├── chip-arp/ChipArpSynth.ts
    │   │   └── metal-stab/MetalStabSynth.ts
    │   └── fx/master-rack/MasterFxRack.ts
    └── ui/components/
        ├── DisplayCanvas.ts  # 60 FPS oscilloscope & step bar
        └── Knob.ts           # SVG rotary encoder (drag, wheel, Shift, dblclick)
```

## Local Development

### Prerequisites

- **Node.js** `^20.19.0` or `>=22.12.0` (Vite 8 requirement; CI uses Node 22)
- **npm**

### Commands

```bash
npm install
npm run dev       # Start Vite dev server on http://localhost:5173
npm run build     # Type-check with tsc and build production bundle into dist/
npm run preview   # Serve dist/ locally to verify the production build
```

## Contributing & Deployment

- Direct pushes to `main` are protected. Develop changes on a feature/fix branch and open a Pull Request into `main` — see [CONTRIBUTING.md](./CONTRIBUTING.md) for guidelines.
- `.github/workflows/ci.yml` runs `npm run build` (`tsc && vite build`) and repository hygiene checks on every Pull Request targeting `main`.
- Merging into `main` triggers `.github/workflows/deploy.yml`, which builds `dist/` and deploys automatically to GitHub Pages.

## License

Licensed under the [MIT License](./LICENSE).
