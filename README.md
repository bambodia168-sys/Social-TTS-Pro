<p align="center"><img src="app/assets/icon.png" alt="Social TTS Pro" width="144"></p>

# Social TTS Pro

**Offline-first multilingual text-to-speech studio for Windows and macOS.**

Social TTS Pro converts Khmer, English, Chinese, and mixed-language scripts into narration for news, education, videos, audiobooks, and character dialogue without paid speech APIs.

**Status:** v0.1.8 — responsive full-width audio dock and main footer candidate; production multilingual synthesis and signing verification remain release gates. See [implementation status](docs/IMPLEMENTATION_STATUS.md).

## Product metadata
- Version: 0.1.8 (development candidate)
- Author: Ton Samith
- Website: https://tonsamith.com
- Target: Windows x64 and macOS Apple Silicon; Intel macOS shell builds are provided for development, but the pinned Intel speech runtime is not supported yet
- License: Proprietary application (proposed; see LICENSE for the application source). Third-party model/code licenses apply separately.

## Primary workflow
1. Paste or import text (.txt, .md, .srt, .docx planned).
2. Set language Auto / Khmer / English / Chinese / Mixed.
3. Select a voice and speech type (News Reader is default).
4. Click Generate, listen to preview, and export WAV or MP3.
5. Optional advanced controls: speed, pitch, pauses, pronunciation, batch queue.

No sign-in, external subscription, repeated consent dialog, or mandatory API keys for local speech generation.

## Organized feature groups
1. **Text Studio:** editable script, paragraph segmentation, language detection, Khmer Unicode normalization, Chinese punctuation, numerals/dates, per-segment overrides.
2. **Voice Library:** Man, Woman, Child (only supported voices), Main Character, Supporting Character, Elder, News Anchor; these are preset tags, not guaranteed voice models.
3. **Speech Type:** News Reader, Conversational, Professional, Educational, Storytelling, Documentary, Announcement.
4. **Expression:** Neutral, Happy, Sad, Serious, Excited, Angry, Whispering; Shouting and Singing are experimental and hidden unless a tested model supports them.
5. **Voice Tuning:** pace, pitch, pause, emphasis and output volume. Controls must declare model capability and never silently pretend to work.
6. **Language Mixing:** auto-detected EN/KM/ZH text spans, per-span synthesis if necessary, silence/crossfade alignment, pronunciation override.
7. **Preview & Export:** playback and waveform, sentence/regenerate, WAV/MP3 first, later FLAC/SRT timestamps when supported.
8. **Projects & Batch:** autosave, text/audio drafts, batch queue, retry, per-file progress, cancellation and recovery.
9. **Models & Settings:** opt-in local model download with checksum, capacity, progress, CPU/GPU selection and fallbacks; optional advanced voice cloning only with rights to the recording.

## Model plan
- Multilingual premium-quality path: VoxCPM2 (Khmer, English, Chinese; larger local model); verify per-OS runtimes and memory consumption.
- Faster English/Chinese fallback: MeloTTS (MIT) or Kokoro (Apache-2.0 model), based on benchmarked OS/platform support.
- Do not claim that MeloTTS or Kokoro provides Khmer.
- Download models separately; don't bundle large model weights into the installer.

See [docs/PRODUCT_SPEC.md](docs/PRODUCT_SPEC.md) and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Release acceptance
A build is not release-ready until native Windows and macOS build jobs, real Khmer/English/Chinese synthesis, mixed-language tests, no-network offline generation, installer smoke tests, cancel/retry, and export file verification all pass.

## Development candidate
See [implementation and test status](docs/IMPLEMENTATION_STATUS.md) for setup, completed source, limitations and outstanding release gates.


### Runtime setup and repair (v0.1.1 and later)
Use **Models → Repair runtime** to reinstall compatible Python dependencies without removing model weights. On Apple Silicon the app detects existing Homebrew FFmpeg 7 shared libraries; otherwise use **Settings → Choose library folder**. Windows requires compatible FFmpeg 7 shared DLLs. Do not force-link an alternate Homebrew FFmpeg or remove existing models. Use **Check runtime** and then generate a short speech sample.


### Character voice consistency (v0.1.2)
In Studio choose VoxCPM2, the character preset, **Locked**, and **Studio** quality (20 diffusion steps; Fast uses 10 and Maximum 28). Generate a short preview, listen, then **Save this voice** when the speaker is suitable. A local WAV reference is reused across later sentences and scripts with that preset, including language switches. Reset deletes only the selected saved voice. No recordings are uploaded. Each preset has its own slot; no exact identity, pronunciation, or gender/age guarantee is implied. The model can still make mistakes and Maximum is slower. Quality checks detect defective waveforms, not phonetic accuracy. Existing models and runtimes are reused.


### Recording history (v0.1.3)
Every successful new Studio generation and Queue synthesis is saved automatically in **History**. Search its recording name or script preview, replay the original WAV, rename it, inspect the original script and settings, restore it to Studio, or export WAV/MP3. With VoxCPM2 Locked mode, the usable reference sample is archived independently with each recording; **Use this voice** applies that reference to new text without replacing the text or overwriting a preset. Audio-only entries (including Kokoro and Flexible synthesis) still allow playback, settings restoration and export. A history entry can be deleted after confirmation; exported files and existing preset profiles are not deleted. History is local and uses disk space; recordings are not automatically purged. Earlier exported files are unchanged, but v0.1.2 and older did not persist a complete generation journal, so previous recordings are not reconstructed automatically. A failed history write leaves the completed preview available for explicit export.


### Long-form conversion and recovery (v0.1.4)
The fixed 45-minute synthesis deadline is removed. Long scripts are rendered in segments at sentence and safe clause boundaries, with an immutable job manifest and atomically published PCM WAV checkpoints. The progress panel shows completed segments and the worker heartbeat, not guessed inference percentages. Pause preserves completed segments. Reopen Studio and choose **Resume** under unfinished conversions; the last incomplete segment is rendered again. A closed window can continue in the background (enabled by default); reopen from the tray or Dock, or choose Pause and quit. A fully powered-off computer cannot synthesize. Existing v0.1.3 failures cannot be reconstructed as they had no durable segment journal. Resume is explicit and does not replace your current draft.
New defaults select Auto (CUDA, then MPS, then CPU), keeping Studio 20 steps. Explicit existing CPU selections are preserved; choose Auto to try hardware acceleration. Reference features are cached within a conversion when supported by the installed VoxCPM2 API. CPU fallback retains saved segments. Actual inference performance and voice quality require hardware A/B measurement. The new player provides play/pause, ten-second seek controls, timeline and volume; light/dark appearance is saved locally.


### Acceleration diagnostics and checkpoint preview (v0.1.5)
The compute selector appears immediately under Engine. **Check hardware** performs runtime imports and a small GPU tensor test when available; it is not a full speech benchmark. Auto tries a tested CUDA/MPS device first. Older drafts with explicit CPU mode stay unchanged. On macOS the optional CPU fallback setting now enables PyTorch's per-operator MPS fallback before importing Torch, rather than immediately abandoning the accelerator for unsupported operations. The worker reports the selected device and the reason for whole-job CPU fallback; some MPS operations may still run on CPU. No quality-step reduction or model replacement is performed.
The progress panel shows completed audio duration (before pauses/mastering), measured audio-seconds per wall-second for newly rendered segments, latest segment duration, and a character-weighted ETA. Heartbeats do not erase the device indicator. Listen to the latest committed raw segment while rendering or from an unfinished conversion; this does not replace or export the main preview. Recovery allows selecting a different compute device while retaining the original script, settings, model revision, voice anchor, and completed audio. Fully checkpointed renders can assemble without loading the model again.
Actual speedups and perceptual voice consistency must be verified on real hardware; CPU fallback and per-operator dispatch may be slower on some systems. Existing v0.1.4 checkpoints are compatible, but finish or explicitly pause active work before replacing the app.

### Playback repair and waveform (v0.1.6)
The reported v0.1.4 issue showed a valid 3m08s exported WAV that played outside the app, but both embedded players stayed at 00:00. The shared media route now serves owned WAV files directly with explicit MIME, length and byte ranges (including seeking and partial content responses), rather than relying on a nested file URL fetch. Studio and History use the same managed player and immutable recording URL where possible. A bounded 64 MiB IPC-to-Blob fallback automatically retries a failed/stalled media load; if neither route can play the recording, Retry and Open in system player are available. Stored audio is never transcoded or modified for playback. Larger files use streaming rather than loading the whole WAV into memory.
The player displays actual duration, sampled PCM waveform amplitude, seek position, loading/errors, volume, mute, +/-10-second controls and pitch-preserving playback speed (0.75–2×). Playback speed does not change exported audio. Studio loads the latest saved recording at startup without replacing the draft. Saved checkpoint preview supports previous/next segments. New History entries record actual elapsed conversion time; resumed jobs show last-resume time instead of a misleading whole-job speed. For a controlled CPU/MPS comparison generate the same short script with the same quality, voice reference, settings and model revision, then compare the measured full-run history values. Measure cold and warm starts separately.
All 54 local regression tests passed, including exact byte ranges for a 188-second PCM WAV, FFmpeg metadata chunks, duration, real waveform samples, memory fallback and managed route validation. CI native smoke tests now require the media clock to advance, pause and seek in Studio/History/segment players, and force the local-Blob fallback. Native results and real speech throughput/quality are still pending. Segment audition does not alter or regenerate saved segments.


### Voice library, segment repair and performance (v0.1.7)
- **Voices:** from a History recording with a saved VoxCPM2 reference, enter a name and Save to Voices. Search, audition, rename and reuse multiple references for the same role. A library reference is copied rather than linked to the original recording. Deleting the original does not remove the voice; a deleted voice linked to a draft or queue item requires explicit replacement.
- **Pronunciation overrides:** in Studio, enter literal substitutions such as `App NoDrug => អេប ណូដ្រាក់` (illustrative spelling, adjust by listening). Up to 32 unique rules, 80 characters on each side. Longest literal match, single pass; original editor and history script are preserved. This is not automatic linguistic correction. Rules are saved with the script.
- **Editable speech:** new History entries retain raw PCM segments and their exact text plan. Open Review and repair speech segments, choose a segment and listen; regenerate a chosen VoxCPM2 segment with the original voice reference/settings and a new seed, then reassemble and master a new History revision. The original recording and all other raw segments remain byte-identical. A model revision mismatch is rejected rather than silently re-synthesizing with new weights. Paused repairs can resume. Old recordings without segment archives can still play and restore scripts, but cannot retroactively regenerate individual segments. Kokoro supports segment audition, not regeneration. Editable archives consume additional local disk space.
- **Performance:** reuse encoded reference features between warm jobs when the reference content and loaded model/device match; only one cached reference is retained. Checkpoint validation seeks to the final frame rather than reading an entire PCM segment twice. Optional CPU thread count in Settings (Automatic keeps PyTorch defaults); actual model preparation time, warm/cold status, thread count and existing render metrics are shown. Neither acceleration nor thread tuning changes Studio's 20 synthesis steps. GPU speedup is not guaranteed; benchmark the same script on the target device.
- **Audio:** retain bounded active-speech leveling, headroom and smooth segment boundaries, add DC-offset removal before the level measurement. Objective checks cannot establish Khmer pronunciation, naturalness or identical speaker identity.
- Existing models, drafts, named presets, History and long-form checkpoints are preserved. No automatic installation; native packaging and real speech review are required before production release.


### Full-width responsive audio dock (v0.1.8)
Studio removes the preview title and restored-recording title. The shared glass-style audio player places its waveform and seek slider across the entire available width, independent of the playback controls. Generate and Export occupy a separate compact action row. Playback pause stays in the player; the conversion-specific pause is visible only inside the active conversion progress card so resumable work still has a stop control. Operation errors and meaningful status messages remain accessible. Settings is the last sidebar item, and the application version and author are in a main-area footer. Light and dark themes use translucent surfaces; the workspace scrolls independently of the main footer on compact windows.
