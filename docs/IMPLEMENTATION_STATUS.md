# v0.1.0 — development candidate

This branch implements the first functional source candidate. It is **not a verified production release**. No release tag, installer publication or automatic updater is enabled.

## Run locally
Install Node.js 24 and Python 3.11; Windows requires the Python launcher on PATH, macOS may require setting SOCIAL_TTS_PYTHON to the full Python executable path before starting the app. Run:
```sh
npm ci
npm test
npm start
```
Open Models and install an engine once. This creates an isolated Python environment under the application data directory and downloads a local Hugging Face snapshot, recording its resolved revision and SHA-256 file hashes. Runtime dependencies and model downloads require internet access only for installation; the generation worker is configured for offline Hugging Face/Transformers mode. The full file-integrity check is available from Models. Recorded hashes detect changes after download; they are not independent publisher-signed checksums. Python and model packages are not bundled. VoxCPM2 package 2.0.3 is selected; seed is set through PyTorch rather than an unsupported API argument. English Kokoro may need eSpeak NG installed. Test model generation before relying on it.

The app uses Electron (instead of the previously proposed Tauri shell) for the initial cross-platform development candidate. Electron keeps the speech runtime out of the renderer and the AI model out of the installer, but the shell is larger than Tauri. CSP, sandboxed context isolation, restricted IPC and no remote web content are enabled.

## Implemented source
- Flat desktop editor with SVG icons, autosaved draft, TXT/MD import, mixed Unicode.
- Separate voice, delivery, emotion, tone, timing and device controls; voice design is experimental.
- VoxCPM2 local model adapter, preserving mixed-language text within each sentence; English-only lightweight Kokoro adapter.
- Model installation and integrity check, local Python environment, progress messages, cancellation.
- Audio preview, speed adjustment, WAV/MP3 export, 100-item sequential queue (WAV files).
- Native Windows and macOS build workflow creates unsigned candidate artifacts only when its build and packaged-shell smoke checks pass.
- No paid speech APIs, sign-in or repeated consent screens.

## Local verification (2026-12-21)
- 5 Node tests + 5 Python tests passed (script validation, Unicode, integrity, subprocess error handling, draft persistence).
- JS syntax and Python compilation passed.
- FFmpeg encoded a synthetic audio fixture to 48 kHz mono PCM WAV and MP3; this validates encoding, not speech synthesis.
- Headless Chromium tested the actual HTML/CSS/JS via mocked IPC (editing, page navigation, capability gating, failure recovery); inspected at 1280×850 and 820×620. This is not a native Electron or inference test.
- Native Electron download failed in the execution environment; production voice models and Python inference packages were not installed or executed.
- Release gates remain open: actual multilingual speech (including code-switching), native listening and pronunciation QA, offline network-isolation test, engine/library compatibility on Windows and macOS, cancellation under real inference, measure startup/RTF/memory, commercial third-party licensing review, final signing and installer install/uninstall tests.

## Known limitations and future work
- No validated fixed speaker identity or singing/shouting. Voice, emotion and tone labels map to experimental VoxCPM2 textual instructions, not measured presets.
- A new worker loads the model per generation/queue item; performance and hardware support are unbenchmarked.
- No waveform editor, pronunciation dictionary, project library, per-segment override, model removal UI, or persistence of batch queue in this candidate.
- Python packages require further transitive version locking and platform-specific runtime QA; model snapshots are pinned at install time rather than to a single audited release revision.
- No unsigned automatic installation or updater. Release publication remains manual and gated.

## Offline pronunciation and real speech QA
The Kokoro setup explicitly installs its English spaCy model during model installation rather than letting Misaki download it on first synthesis. Generation fails clearly if that resource is missing. Run `tests/real_speech_smoke.py --models <local-models> --engine vox --output <qa-folder>` with the installed VoxCPM2 runtime Python to generate Khmer, English, Chinese, mixed-language and code-switched samples plus timing metrics. Run with `--engine kokoro` in its own environment for English. Disconnect networking before the test and listen to each actual sample. This script has not been run with weights in the current environment.
