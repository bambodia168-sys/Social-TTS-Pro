# Architecture — planned, not implemented

## Desktop shell
Recommended Tauri 2 + React + TypeScript + Tailwind, Lucide SVG icons. Tauri keeps a lean shell; native inference worker is a separate local executable launched on demand. Compare Electron only if Python packaging or platform support becomes a blocker.

## Speech worker
Python 3.11 local sidecar, IPC via localhost bound to 127.0.0.1 with random per-session token or stdio JSON messages; no external speech APIs. Separate processes handle model download and synthesis. Keep inference isolated from renderer, block arbitrary input file path traversal and never expose worker on 0.0.0.0.

Modules:
- text_normalizer: Unicode, Khmer numbers, Chinese segmentation, acronyms
- segmenter: language spans and paragraph positions
- voices: presets and capability metadata
- engine_voxcpm2: Khmer/English/Chinese advanced synthesis
- engine_fast: English/Chinese fast model selected by platform
- audio: concatenate chunks, loudness normalize, WAV/MP3 encode
- jobs: cancellable generation with progress and retry
- model_manager: verified downloads, local install, paths, disk status
- project_store: local-only saved scripts/selected voice/settings

## Runtime boundaries
No model weights shipped in initial installer. Models installed separately on demand after clear size notice. Never automatically overwrite a user's models or projects. Model versions are pinned and SHA-256 verified. Offline synthesis must function after installation.

Use conservative defaults: one inference job at a time, lazy model load, unload after idle and streaming preview only for supported models. Inspect Mac Apple Silicon MPS, Windows CPU and NVIDIA CUDA capabilities; no unsupported promises about Intel acceleration.

## CI target
- Frontend lint and TypeScript typecheck.
- Unit tests: Khmer Unicode, mixed-language routing, presets, capability gates.
- Python smoke tests of each adapter with stub engines.
- Windows/macOS packaging workflows.
- Release gate: real audio generation and installer checks before claiming release readiness.
