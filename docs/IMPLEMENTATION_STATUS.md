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


# v0.1.1 — runtime and studio repair candidate

## Changes
- Retains the official app icon and existing application ID/data paths.
- Adds a dedicated bottom-left Settings page for defaults, device/fallback, warm runtime, export format, local storage, FFmpeg library selection and diagnostics.
- Generate starts directly in Studio, including when the runtime needs a check; the batch queue is separate. Jobs persist locally, interrupted items are recoverable, completed items are skipped on retry.
- Model Manager separates install/resume, repair runtime, check runtime, verify files and explicitly confirmed model removal. Runtime presence is not the same as a valid runtime.
- Model downloads pin a resolved revision during retries, request file metadata, report byte counts, percentage, transfer rate, remaining bytes, ETA and per-file progress. When total bytes are unknown the progress bar is indeterminate. A 30-second lack of reported byte advancement is labelled waiting, not a proven network failure. Cancellation preserves the Hugging Face local download cache for retry.
- VoxCPM2 2.0.3 uses the Apple Silicon compatibility candidate torch 2.8.0 / torchaudio 2.8.0 / torchcodec 0.7.0. Kokoro 0.9.4 uses torch 2.8.0. Runtime repair leaves the model directory untouched. Import checks require actual JIT, TorchCodec and speech engine imports. Kokoro checks that the English spaCy model loads.
- The app detects Homebrew FFmpeg 7 shared libraries on macOS or a user-selected shared-library folder; the subprocess gets the relevant library path. This does not replace the system's default FFmpeg. Shared FFmpeg still needs to be installed; the packaged static FFmpeg executable is for output encoding only.
- A sequential persistent speech worker reuses the loaded model for compatible requests. One model is retained at a time, for at most five minutes idle, unless disabled in Settings. A device-specific failure can retry on CPU. Model quality and performance have not been benchmarked.
- Development macOS packages use ad-hoc signing; CI verifies the mounted DMG signature and produces SHA-256 checksums. Developer ID signing/notarization and production auto-installation remain disabled.

## Verification and compatibility boundaries
- Local regression: 10 Node + 8 Python tests (18 total). Download tests use controlled fixtures; no model weights are downloaded in the unit suite.
- The native shell CI smoke test exercises Settings persistence, direct Studio generation's missing-model error and queue insertion with isolated temporary data. The local browser executable was unavailable; full visual and native audio QA is still required.
- CI checks actual pinned VoxCPM2/Kokoro imports on Apple Silicon. Real Khmer, Chinese, multilingual and offline synthesis, MPS performance, Windows shared-library/runtime QA, and commercial dependency licensing/security review remain release gates.
- The user previously verified imports for the pinned stack on Apple Silicon using Homebrew FFmpeg 7. That is not a full synthesis test. Do not rerun model downloads when only repairing runtime dependencies.
- Intel macOS app packaging is supported; PyTorch 2.8 official macOS wheels do not provide Intel support. This candidate reports that limitation instead of attempting a broken installation. A separate validated Intel inference runtime is still required.
- No production release is authorized by CI packaging alone. Native installers are explicitly development candidates.


# v0.1.2 — voice quality and consistency candidate
- Retains v0.1.1 settings, download tracking, runtime repair, app icon and direct Studio generation. Uses the same installed model weights, Python environments and application ID.
- Replaces independent text-only synthesis with VoxCPM2 reference conditioning. Locked (default) takes the first suitable generated sample, trimmed to at most 12 seconds, and passes the same reference file to each later segment. Very short opening sentences may precede the reference. Flexible mode keeps independent generation.
- Save this voice explicitly saves an approved generated reference to the local preset slot; subsequent locked jobs use it from the first sentence. Reset removes only that slot after confirmation. No automatic profile saving, external uploads or modification of the downloaded weights.
- Fast/Studio/Maximum use 10/20/28 diffusion steps respectively. Higher steps may help detail, but can take longer; actual quality depends on model and text.
- Conservative active-speech leveling, peak headroom and 6 ms edge fades reduce level discontinuities without changing pitch. A bounded retry handles invalid, very short, silent or heavily clipped waveforms. Final output includes a gentle high-pass and peak limiter.
- Unit verification: 12 Node + 15 Python tests (27 total); reference conditioning checked against a mock model and synthetic signals. Source tests do not certify real audible naturalness, Khmer pronunciation, or exact speaker identity. Native CI packaging and actual model-based A/B listening still required.
- In the original supplied recordings, FFmpeg measured loudness range 6.1 LU for audio.wav and 2.0 LU for News Reading 1.wav. This measures level variation, not pronunciation quality or speaker identity. The user recordings are not included in the repository.


# v0.1.3 — persistent voice history candidate
- New History sidebar view, newest-first list, search and engine filter, local audio storage count, playback, rename, original script/settings, restore, export, delete and reusable voice references.
- Each successfully generated Studio or Queue recording has an independent UUID-addressed history directory, containing the WAV, metadata, and optional VoxCPM2 reference. Capture takes place before Queue export; a failed export does not erase a valid recording. Unfinished/cancelled synthesis does not create a recording.
- Atomic staging and rename prevent partially written entries appearing in history. Existing preview cleanup never removes persisted history. If saving fails, the working preview remains available for export and the user is warned.
- History reference reuse is explicit and scoped to the selected studio/queue script, without replacing existing character preset files. References are copied into each derived recording, so deleting a parent does not delete its descendants. Deleting a referenced entry makes queued scripts linked to it require another reference; the draft can clear the selection.
- Earlier releases did not maintain a history journal. Prior exported WAV/MP3 files are unchanged, but no retroactive transcript reconstruction or import is performed. No history auto-purge or internet upload.
- Local regression: 18 Node + 15 Python tests (33 total). Store unit tests cover independent recordings, persistence after reopen, WAV metadata, missing files, corruption isolation, copying reusable references, rename, deletion, and input path validation. Native CI fixture smoke tests exercise opening History, filtering, renaming, audio metadata decoding, restoring script/voice, and a failed generation leaving history untouched. Fixture tests do not run AI speech inference. Production speech-quality, Windows runtime and signing gates remain unchanged.


# v0.1.4 — long-form conversion and recovery candidate
- Removes the fixed 45-minute total request deadline. The worker emits a heartbeat every 15 seconds where the runtime permits; missing heartbeat displays a waiting status without killing a slow model. Explicit pause and process exit still terminate the active request.
- Saves an immutable local conversion journal, snapshots any selected reference and atomically syncs independently validated segment WAV files. The checkpoint signature binds script segments, model revision, sample rate and voice settings. Resume skips valid committed segments, restores the original character reference, and renders the incomplete segment again. The history ID is the same as the conversion ID so a crash after archiving does not duplicate the recording.
- Closing the main window while converting can hide the app and keep the process alive (tray/Dock to reopen). The app provides a Pause and quit tray action and an app-suspension blocker while converting. OS shutdown, forced termination, or sleep may interrupt execution; explicit resume after reopen preserves committed portions. No external daemon or cloud execution. Storage hardware failures can still lose work.
- Auto accelerator is the new default; explicit CPU selections remain unchanged. Reference feature caching is attempted only when the model exposes the relevant API; fallback uses the standard generate wrapper. No inference-step reduction, weight quantization, or automatic engine change. Long clauses are split at safe boundaries, potentially adding pauses; native quality and speed gains are not benchmarked.
- Custom accessible audio transport for Studio/History, animated progress, saved counts, worker status, and persistent light/dark theme. History, presets, models and drafts retained.
- Regression suite: 21 Node + 20 Python tests (41 total); simulated interruption preserves the first audio checkpoint byte-for-byte and restores the original reference, with remaining segments regenerated only. Native CI fixture tests exercise saved conversion listing, theme persistence, player readiness and prior History flows. Real VoxCPM2 quality, acceleration, long-run native background behavior, shutdown testing and production signing remain unverified.


# v0.1.5 — acceleration diagnostics, preview and recovery
- Compute device is visible near Engine. Runtime checks include a small accelerator tensor operation, with actual selection and fallback reason reported to Studio and local logs. Apple MPS per-operator CPU fallback is enabled only when fallback is enabled. Auto preserves explicit CPU drafts rather than silently overriding user preferences. Kokoro selection no longer forces later VoxCPM2 drafts to CPU when switching engines.
- Recovery accepts a different execution device while preserving all checkpoint-bound text, quality and reference data. Fully saved checkpoints can assemble without reloading model weights. Existing checkpoint signatures and segmentation are unchanged.
- Listen to the latest validated checkpoint using the existing custom player while synthesizing or after a pause. Partial raw audio is clearly separate from the final, mastered/exportable recording. Progress displays actual saved audio duration, measured render speed, last segment processing time, character-weighted ETA and the selected device; heartbeat remains truthful, and indeterminate activity animates separately from committed progress.
- 23 Node and 26 Python tests (49 total) passed locally. Tests cover device selection, failed GPU probe, fallback opt-out, fallback reason, v0.1.4 checkpoint reuse across device changes, raw segment path validation, unchanged committed bytes, fully saved assembly without model load and render-rate reporting. Packaged native smoke verification adds checkpoint preview playback and compute selector checks. Real long-form Khmer inference, actual speed improvement and voice quality remain unbenchmarked; production release/signing gates remain unchanged.


# v0.1.6 — shared playback repair, waveform and performance records
- User-confirmed v0.1.4 long-form Khmer conversion produced a 3m08s, 17.3 MiB recording with playable export, but embedded Studio and History players displayed 00:00. Exact failure on the user's machine is not reproduced here. Replaced the shared file-fetch transport with explicit WAV range streaming, immutable History URLs and a bounded local byte-buffer fallback. Existing recordings are read unchanged.
- New shared player provides metadata/loading/error states, real sampled waveform, accessible seek, play/pause, mute, volume, +/-10-second skip, and pitch-preserving playback-rate control. Explicit retry/system-player fallback if media loading fails. Studio can restore the newest recording without touching the current draft. History Show more is hidden when not applicable.
- Preview previous/next saved checkpoints while rendering or paused. No destructive segment regeneration. New recording metadata stores elapsed last-run time; only non-resumed jobs display overall audio-duration/wall-time ratio. Existing records are not backfilled.
- 28 Node + 26 Python tests passed locally (54 total). Additional real FFmpeg-generated 188-second mono WAV check returned 188.0 seconds, 96 sampled peaks and exact 206 range response bytes. Stronger native smoke test uses a long WAV with metadata and requires actual playback time advancement, seek, pause, and verified Blob fallback, not only positive duration. Native packaging/playback, actual MPS speed, user-device playback and full production gates remain pending.


# v0.1.7 — editable segment history and named voice library
- Named voice library stores independent validated reference WAVs and metadata; search, audition, rename, reuse and explicit delete. Existing per-role profiles remain available.
- Analytically bounded literal pronunciation rules stored with drafts, queues, History and resumable plans; no automatic translation or linguistic correctness claim.
- Archive exact segment text/PCM for new conversions; legacy plans upgrade only after signature validation. Single-segment VoxCPM2 revision stages an independent copy and retains the original anchor and all other PCM files. Re-mastering creates a new recording. Older recordings without raw segments cannot use repair. More local storage is required.
- Warm reference cache keyed by content within a loaded model/device, efficient structural WAV checkpoint validation, optional worker thread count and measured model-load telemetry. Studio quality remains 20 steps. Actual CPU/MPS throughput and perceptual quality remain target-hardware tests.
- DC-offset removal before bounded active-speech normalization, retaining signal rejection and retry behavior.
- 31 Node + 32 Python regression tests passed locally (63 total). Native CI smoke extends existing 188-second playback fixture with archived segment text and playback, independent named voice save/play/rename/use, CPU settings, and preserved existing playback checks. A standalone local browser test could not launch because the Chromium executable was absent; native UI results pending. Real inference and full production signing gates remain open.


# v0.1.8 — responsive glass playback dock
- Removed visible preview/last-recording labels and sidebar Offline-first status; restored recording still loads automatically and remains playable. Moved app version/author to the main footer and kept Settings at bottom left.
- Full-width waveform and scrubber with theme-aware translucent player surface, compact transport, separate generation/export actions, independent page scrolling and active-task-only Pause conversion.
- Shared player keeps actual playback/seek/mute/speed, streaming, fallback, retry, and system-player controls. Ready/playing redundant text is removed; loading/error/empty feedback is retained.
- 34 Node + 32 Python local regression tests, syntax and HTML ID validation. Native smoke adds actual renderer geometry checks at standard and compact dimensions in both themes, as well as active/idle conversion button assertions. Native results pending; real speech and production signing release gates unchanged.
