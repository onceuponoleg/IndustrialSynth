# STAHLDECK // MK2

A procedural, browser-based industrial techno groovebox built with **Vite**, **TypeScript**, and the **Web Audio API** — zero UI frameworks and zero audio samples.

## Live Demo

Published automatically from `main` via GitHub Actions: [https://onceuponoleg.github.io/IndustrialSynth](https://onceuponoleg.github.io/IndustrialSynth/)


## Features

- **4-Voice Procedural Drum Machine (`IND-DRUMS MK1`):**
  - **Kick** (routed to a dedicated `DRY BUS` bypassing `CRUSH` and `SPACE`): `TUNE`, `DECAY`, `DRIVE`, and optional sidechain-ducked `RUMBLE`.
  - **Snare** (`TONE`, `DECAY`), **8-bit LFSR Hi-Hat** (`DECAY`, `GRIT`), and **FM Metal Perc** (`CLANG`, `GRIND`), each with independent `MUTE`.
- **Dual Hot-Swappable Synth Deck (`S1 RIFF` / `S2 LAYER`):** Switch engines live without stopping playback via `ModuleRegistry`, preserving knob states per engine and slot. Each engine includes 4 built-in presets:
  - `STAHL BASS` (`synth.acid-fm-v1`): `EBM PUNCH`, `SUB ROLL`, `ACID CUT`, `STEEL SAW`
  - `CYBER 8-BIT` (`synth.chip-arp-v1`): `CYBER LEAD`, `PULSE RIFF`, `DARK 5TH`, `STEEL 8B`
  - `IRON CHORD` (`synth.metal-stab-v1`): `STAHL 5TH`, `COLD MIN`, `ICE BRASS`, `DARK SUS2`
- **Deterministic Pattern Engine:** Seeded Mulberry32 PRNG (`#XXXX` hex seed) with 4-bar phrasing (`A1 → A2 → A3 → B4`) and independent layer mutation (`MUTATE` for drums, `MUT RIFF` / `MUT S2` for synths).
- **Groove & Harmony Controls:**
  - **Groove Modes:** `STAHL / NDH`, `RIFF / STAMP`, `CYBER 8-BIT`, `HEAVY / HALF`
  - **Harmonic Lock Scales:** `MINOR`, `PHRYGIAN`, `DORIAN`, `LOCRIAN` (default: `MINOR`)
  - **S2 Layer Modes:** `OFF`, `STAB`, `OCT`, `PAD`
  - **Arrangement Macros (`GROOVE ENGINE`):** `INTENSITY` (`VERSE` ↔ `CHORUS`), `VARIATION` (`CHUG` ↔ `MELODY`), `FILLS` (`LOOP` ↔ `B4 FILL`)
- **4-Channel Mixer:** Gain knobs, segmented peak VU meters, and kill switches for `DRUMS`, `S1 RIFF`, `S2 LAYER`, and `MASTER` (`FX BYP`).
- **Master FX & Glitch Rack (`MASTER FX & GLITCH`):**
  - Inline `AudioWorklet` processors (`crush-processor`, `stutter-processor`) loaded via `Blob` URL inside `MasterFxRack.ts`
  - Controls: bipolar `DJ FILTER`, `DRIVE`, `CRUSH` (above 300 Hz crossover), `SPACE` (steel hall reverb + dotted-eighth ping-pong delay above 220 Hz)
  - Momentary live pads: `STUT 1/4`, `STUT 1/8`, `STUT 1/16`, `TAPE STOP`
- **Scene Slots (`A` / `B` / `C` / `D`):** Live snapshot switching with `localStorage` persistence (`industrial-deck.scenes.v2`) and shareable `IDK2:` scene codes (export/import modal).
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

*(When `FX BYP` is enabled, both `preFxBus` and the dry kick bus bypass processing and feed the output directly.)*

## Controls

| Control | Action |
| --- | --- |
| `PLAY` / `STOP` or `Space` | Start / stop transport |
| Drag knob left / right (or scroll wheel) | Adjust parameter |
| `Shift` + drag (or `Shift` + scroll wheel) | Fine adjustment |
| Double-click knob | Reset parameter to default |
| Click scene `A`–`D` | Recall saved scene without stopping playback |
| `STORE` → `A`–`D` (or `Shift` + click) | Save current state to slot |
| Right-click scene `A`–`D` | Clear slot |
| `CODE` | Open export/import modal for `IDK2:` scene codes |
| `Esc` | Close scene code modal |
| `LIGHT` / `DARK` | Toggle Light Aluminum / Dark Steel theme |

## Project Structure

```text
.
├── .github/workflows/
│   ├── ci.yml                # Runs type-check & build on PRs to main
│   └── deploy.yml            # Builds & deploys dist/ to GitHub Pages on main
├── index.html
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
    │   │   └── euclidean.ts      # Euclidean rhythm helper (legacy/utility)
    │   └── theory/
    │       ├── prng.ts       # Seeded Mulberry32 PRNG
    │       ├── scales.ts     # Harmonic Lock scales & MIDI/Hz conversion
    │       └── harmony.ts    # Duplicate of scales.ts (legacy/unused)
    ├── dsp/
    │   ├── curves.ts         # Soft-saturation WaveShaper curve
    │   ├── noise.ts          # White & 15-bit LFSR noise buffers
    │   └── worklets/
    │       └── glitch-processor.js # Legacy standalone worklet (unused; inlined in MasterFxRack)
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

*(Note: `public/worklets/glitch-processor.js`, `src/dsp/worklets/glitch-processor.js`, and `src/core/theory/harmony.ts` are not imported at runtime and can be removed safely.)*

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

## GitHub Pages Deployment & Branching

- Develop features and fixes on separate branches (e.g., `feat/...`, `fix/...`) and open Pull Requests into `main`.
- `.github/workflows/ci.yml` runs `npm run build` (`tsc && vite build`) on Pull Requests targeting `main` without publishing.
- Pushing or merging into `main` (or manually triggering the workflow via `workflow_dispatch`) runs `.github/workflows/deploy.yml`, building `dist/` and publishing it to GitHub Pages.
- In your repository settings, set **Settings → Pages → Build and deployment → Source** to **GitHub Actions**.
- `vite.config.ts` uses `base: './'` so assets resolve cleanly under a GitHub Pages repository subpath.
