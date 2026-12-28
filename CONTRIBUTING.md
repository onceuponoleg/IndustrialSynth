# Contributing to STAHLDECK // MK2

Contributions are welcome, especially new synth modules, DSP improvements, bug fixes, and UI polish.

## Workflow

1. Fork the repository or create a dedicated branch from `main` (e.g., `feat/wavetable-synth`, `fix/audio-click`).
2. Keep each Pull Request focused on a single change.
3. Run `npm run build` and `npm run preview` locally to verify TypeScript strict checks, bundling, and live Web Audio playback.
4. Open a Pull Request targeting `main` and fill out the PR checklist.

## Code Standards

- **Language:** All code, comments, UI text, commit messages, and documentation must be in English.
- **Zero-framework core:** Keep the app free of heavy UI frameworks and audio sample files; synthesis and effects run purely on the Web Audio API.
- **Strict TypeScript:** `tsconfig.json` enforces `strict`, `noUnusedLocals`, and `noUnusedParameters`. Do not disable checks with `@ts-ignore` or `any`.
- **Clean commits:** Never commit `node_modules/`, `dist/`, editor caches, or temporary files.
- **Scene compatibility:** Preserve backward compatibility with `IDK2:` scene snapshots and `localStorage` keys unless explicitly bumping the schema version.

## Adding a New Synth Engine

1. Create a module under `src/modules/synths/<your-synth>/` implementing `InstrumentModule` from `src/core/types.ts`.
2. Provide 8 `ParamDescriptor` entries (matching the 4x2 Synth Deck grid) and optionally 4 `ModulePreset` entries.
3. Register the engine in `createDefaultRegistry()` inside `src/core/ModuleRegistry.ts`.
4. Verify live hot-swapping between engines in both `S1 RIFF` and `S2 LAYER` slots without clicks or stuck notes, and verify scene save/load round-trips.

## Reporting Issues

Use the provided GitHub Issue templates. For audio or pattern bugs, include your browser/OS and an exported `IDK2:` scene code if possible.
