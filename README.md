# IndustrialSynth aka STAHLDECK // MK2

A procedural, browser-based industrial techno groovebox built with **Vite**, **TypeScript**, and the **Web Audio API** — zero third-party UI frameworks and zero audio samples. Inspired by Stahlmann.

## Live Demo

Published automatically from `master` via GitHub Actions:

- **URL:** `https://onceuponoleg.github.io/stahldeck/`

## Key Features

- **4-Voice Procedural Drum Machine (`IndustrialDrums`):** Kick + Rumble, Snare, 15-bit LFSR metallic Hi-Hat, and FM Metal Perc with per-voice mute controls.
- **Dual Hot-Swappable Synth Deck (`S1 BASS` / `S2 LEAD`):** Switch synth engines live without stopping playback via `ModuleRegistry`, preserving knob states per engine:
  - `ACID-FM MK1` (`synth.acid-fm-v1`)
  - `CHIP-ARP 8B` (`synth.chip-arp-v1`)
  - `METAL STAB` (`synth.metal-stab-v1`)
  - `DRONE / NOISE` (`synth.industrial-drone-v1`)
- **Deterministic Pattern Engine:** Seeded PRNG (Mulberry32), Euclidean rhythms, and 4-bar phrasing (`A1 → A2 → A3 → B4`). Regenerate tracks from a short hex seed or mutate drums, riff, and lead layers independently.
- **Musical Controls:**
  - **Groove Modes:** `stahl`, `stamp`, `cyber`, `heavy`
  - **Harmonic Lock Scales:** `minor`, `phrygian`, `dorian`, `locrian`
  - **S2 Layer Modes:** `off`, `stab`, `octave`, `pad`
  - **Performance Macros:** `INTENSITY`, `VARIATION`, `FILLS`
- **4-Channel Mixer Strip:** Level controls, peak meters, and mute toggles for `DRUMS`, `S1 BASS`, `S2 LEAD`, plus `MASTER` with `FX BYP`.
- **Master FX & Glitch Rack:** DJ filter, drive, `AudioWorklet`-based bitcrusher/stutter, delay, and momentary tape stop.
- **Scene Slots (`A` / `B` / `C` / `D`):** Instant live switching between song sections (intro, drop, breakdown) with automatic `localStorage` persistence and shareable `IDK2:` scene codes.
- **60 FPS Oscilloscope & Dual Themes:** Real-time canvas oscilloscope with transient parameter readout overlays, plus **Dark Steel** and **Light Aluminum** themes (`localStorage`).

## Controls

| Control | Action |
| --- | --- |
| `PLAY` / `STOP` or `Space` | Start / stop transport |
| Drag knob left / right | Adjust parameter |
| `Shift` + drag knob | Fine adjustment |
| Double-click knob | Reset parameter to default |
| Click scene `A`–`D` | Recall saved scene without stopping playback |
| `STORE` → `A`–`D` (or `Shift` + click) | Save current state to slot |
| Right-click scene `A`–`D` | Clear slot |
| `CODE` | Export / import `IDK2:` scene snapshot code |
| `LIGHT` / `DARK` | Toggle steel / aluminum theme |

## Project Structure

```text
.
├── .github/workflows/
│   ├── ci.yml                # Type-check & build on PRs to master
│   └── deploy.yml            # Auto-build & deploy to GitHub Pages on master
├── index.html
├── tsconfig.json
├── vite.config.ts
└── src/
    ├── main.ts               # Entry point, rack layout, Vite HMR cleanup
    ├── styles/
    │   ├── tokens.css        # Dark Steel & Light Aluminum design tokens
    │   └── rack.css          # Hardware-inspired CSS Grid layout
    ├── core/
    │   ├── AudioEngine.ts    # AudioContext, routing, hot-swapping, scenes
    │   ├── ChannelStrip.ts   # Mixer channel gain, mute, peak metering
    │   ├── ClockScheduler.ts # Lookahead 1/16 step scheduler
    │   ├── EventBus.ts       # Typed pub/sub bus
    │   ├── ModuleRegistry.ts # Registered synth engines
    │   ├── types.ts          # Shared TypeScript interfaces & types
    │   ├── theory/
    │   │   ├── prng.ts       # Seeded Mulberry32 PRNG
    │   │   └── scales.ts     # Harmonic Lock scales & MIDI/Hz helpers
    │   └── generator/
    │       ├── euclidean.ts  # Euclidean rhythm generator
    │       └── PatternEngine.ts
    ├── dsp/
    │   ├── curves.ts         # WaveShaper distortion curves
    │   ├── noise.ts          # White & 15-bit LFSR noise buffers
    │   └── worklets/
    │       └── glitch-processor.ts
    ├── modules/
    │   ├── drums/industrial-drums/IndustrialDrums.ts
    │   ├── synths/
    │   │   ├── acid-fm/AcidFmSynth.ts
    │   │   ├── chip-arp/ChipArpSynth.ts
    │   │   ├── industrial-drone/IndustrialDroneSynth.ts
    │   │   └── metal-stab/MetalStabSynth.ts
    │   └── fx/master-rack/MasterFxRack.ts
    └── ui/components/
        ├── Knob.ts
        └── DisplayCanvas.ts
