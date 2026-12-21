# Social TTS Pro — Product Specification (v0.1.0)

## UX principles
- Premium, flat, professional studio UI: no dashboard cards, noisy section backgrounds or onboarding gates.
- Single window: narrow icon sidebar (Studio, Projects, Queue, Voices, Settings), wide text editor, compact right inspector, and bottom audio transport.
- Use Lucide SVG icons; consistent 20px icon size; accessible focus/keyboard navigation.
- English UI default, optional full Khmer and Chinese UI localization with proper Unicode fonts.
- One-click Generate from an empty-start screen after text input, voice selection defaults to News Reader + Neutral.

## Feature map (initial priorities)
| Group | v0.1.0 initial build | Later |
| --- | --- | --- |
| Text Studio | paste/edit, txt import, automatic Unicode normalization, multilingual spans | DOCX, SRT import, script tagging |
| Language | Khmer, English, Mandarin Chinese, mixed segments | per-word overrides and expanded accent library |
| Voice | available model voices, male/female labels if confirmed by metadata | age/roles, custom voice profiles |
| Speech Type | news, conversational, professional, educational presets | documentary, storytelling, announcement |
| Emotion | neutral and supported expressiveness | happy/sad/angry/whisper, sing/shout experimental |
| Speech tuning | speed, volume, paragraph pauses | pitch, emphasis and phoneme controls if actually supported |
| Preview | play/pause, stop, regenerate selected segment | waveform editor, segment drag/drop |
| Export | WAV and MP3 | FLAC and subtitle timestamps |
| Queue | progress, cancellation and error details | parallel batch jobs, recovery |
| Models | install/verify/remove, download progress and status | per-language automatic benchmarks |
| Projects | local autosave, save/open | archive and batch recovery |

## Model capability contract
Every speech engine must expose explicit capabilities:
- language_codes
- supported_platforms
- voice_ids, descriptions and approved age-role labels
- speed_control, pitch_control, emotion_control, streaming
- native_sample_rates
- available_device_backends
- memory_estimate_mb and download_size_bytes

Disable controls when unsupported, explaining why. Never advertise pitch, singing, shouting or character identity unless supported and tested.

## News Reader pipeline
1. Normalize Unicode, digits, currency and date expressions with language-specific rules.
2. Split into sentence chunks; detect language for each chunk, permit manual overrides.
3. Apply news-reader neutral/serious style to each chunk.
4. Synthesize locally and normalize loudness; preserve natural paragraph pauses.
5. Stitch with low-click transitions; preview and export.
6. Preserve exact original text in project files; never silently translate scripts.

## Speech categories
- Voice identity/role: News Anchor, Woman, Man, Child, Senior, Lead Character, Supporting Character, Narrator. Only display if a tested voice/profile exists.
- Delivery preset: News Reader, Conversation, Professional, Educational, Documentary, Storytelling, Announcer.
- Emotion: Neutral, Happy, Serious, Sad, Excited, Angry, Whisper; individual emotions only if supported.
- Tone: Default, High, Low; pitch-shift fallback can degrade naturalness and should be marked as post-processing.
- Language: Auto, Khmer, English, Chinese, Mixed.

## Reliability & distribution
- Fully local conversion after first model download; no paid API keys.
- Graceful cancel, queue retry, model missing messages and disk-space checks.
- Prompt for model install only when first needed, not repeatedly before using app.
- Offline export, local project files, default privacy.
- CPU-friendly lightweight model as an optional install; heavier Khmer multilingual model as opt-in.
- Keep automatic updates signature-gated until Windows Authenticode and Apple Developer ID signing are configured.
- Licenses: verify code, model weights and voice data separately before redistribution.

## QA release gate
- Khmer Unicode grapheme integrity and natural pronunciation checked by native speaker.
- Chinese punctuation/numerals and English acronyms tested.
- Khmer+English and Khmer+Chinese within same paragraph tested.
- Offline run, memory footprint and startup measured on real Windows/macOS hardware.
- WAV/MP3 non-empty, correct sample rate, duration, and playback.
- Repeated Generate never opens Settings or clears user project.
- Controls are not enabled for unsupported engine capabilities.
