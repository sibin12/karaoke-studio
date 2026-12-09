# Karaoke Studio

**Live:** https://sibin12.github.io/karaoke-studio/

A browser-only karaoke maker for singers preparing songs for competitions, performances and practice. Upload a song or a video you own, remove the vocals with AI or with traditional processing, trim and polish the track, and download it as WAV, MP3, FLAC or M4A, or as an MP4/WebM video with the karaoke soundtrack.

Everything runs on the user's device: Web Audio, Web Workers, FFmpeg.wasm and ONNX Runtime Web. Nothing is uploaded, there is no backend, there are no accounts, and no paid APIs are used.

## The workflow

**Upload → Generate Karaoke → Listen and compare → Prepare for competition → Download**

1. **Upload.** The home screen has three big actions: *Generate Karaoke*, *Trim My Song* and *Edit Video*. Drag-and-drop or the file picker accepts MP3, WAV, M4A, AAC, OGG, MP4, WebM and MOV. Audio is pulled out of videos automatically.
2. **Generate Karaoke.** **AI is the default.**
   - **AI Karaoke:** a real neural source-separation model running locally. See [AI karaoke](#ai-karaoke).
     - It starts automatically after upload when the model is already saved on the device.
     - The first time, it waits for one click that shows the 59 MB download size.
     - If AI can't run on the device, Basic runs automatically instead.
   - **Basic Karaoke (no AI):** traditional centre-channel cancellation. It is a lower-quality fallback, so it is not recommended or shown unless AI can't run on the device or has failed, and it never starts on its own. See [Basic karaoke](#basic-karaoke-no-ai).
   - **Both versions are kept.** Making a Basic version after AI doesn't replace AI in use. Everywhere the karaoke appears, the method is named, and Download warns when the Basic version is selected.
   - **Smoothness level 0–5.** By default it is *Auto*: the lowest level the device needs, chosen from the longest AI step the device test measured. Computers get 0. On phones, a longest step up to 60 ms gives level 1, up to 150 ms gives level 2, and anything longer gives level 3. Users can pick a level, which is remembered, or go back to Auto. the AI rests after each of its 21 steps so the screen keeps redrawing. The rest is 0, 32, 64, 100, 150 or 250 ms per step, plus 0–400 ms between chunks. The control shows the rest in ms, a warning that higher levels reduce lag but take longer, and a live time estimate. For a 40 s excerpt: 14 s at level 0, 33 s at level 3 (measured 35 s), and 60 s at level 5.
3. **Listen and compare.** *Original*, *Karaoke* and *Vocals only* play in sync. Switching between them is instant and keeps the playback position.
   - **Guided steps.** A tracker shows *Upload → Make karaoke → Download*. The main button is **Download my karaoke**: a one-click 16-bit WAV that includes any edits made to the karaoke. After downloading, the app asks *Want to change anything?* with *[Edit my karaoke]*, *[No thanks, I'm finished]* and *[Download again]*. A boxed *Smaller file? Other formats* option (MP3, FLAC, M4A, with sizes) opens Download with MP3 preselected. After about 12 s without activity, the next-step button gets a coloured light running around its border; there is no popup.
4. **Prepare for competition.** This is a non-destructive editor with undo and redo:
   - Drag the start and end markers, or use *Start here* / *End here*.
   - Select on the waveform to *Play selection*, *Remove selection* or *Keep only selection*. *Split here* (or the S key) divides the track into parts.
   - **Parts are colour-coded.** Each part has an alternating teal or purple tint and a labelled strip on the waveform, with matching chips below. Tapping a part's strip or chip selects the whole part, outlined in orange, ready to play, remove or fix.
   - Adjust volume (±12 dB), normalise to −1 dBFS, fade in, fade out, and add silence before the music.
   - Hear the result with the *Before / After* toggle. *Play selection* plays the selected part as it sounds in the current mode.
   - **Fix this part.** Select any portion and:
     - **Remove more voice here:** runs the AI again on just that part (with 2 s of context either side). It uses Basic processing if AI is unavailable.
     - **Use another version here:** AI karaoke, Basic karaoke or the original song for that part only.
     - **Change the volume of this part** (−24 to +12 dB) or **mute** it.
     - **Bring back some voice:** a quiet guide vocal at −30 to 0 dB, for practice.

     Each fix blends in with 30 ms crossfades, shows as a coloured band on the waveform and in a list (click to jump to it, × to remove), and can be undone. A fix that doesn't fit the current track (for example an AI clean-up made for the karaoke, when the original is selected) is listed but not applied, with the reason shown.
   - **Competition check** analyses the result and *suggests* fixes: accidental silence at the start or end, silent gaps, a sudden ending, and distortion. Nothing is applied until the user clicks a fix, and every fix can be undone. The original track is never modified.
5. **Download.**
   - **Tracks:** the prepared track, Karaoke, Original or Vocals.
   - **Formats:**
     - **WAV:** 16- or 24-bit. Uncompressed and recommended for competitions.
     - **MP3:** 128–320 kbps, compressed.
     - **FLAC:** lossless compressed.
     - **M4A/AAC.**
   - **Videos:** MP4 (H.264) or WebM (VP8) with the sound set to *Karaoke*, *Original* or *None*. The karaoke soundtrack is cut to the same range as the video, so it stays in sync.
   - Every export can be played back before saving.

The **Video** screen (video files only) keeps the Phase 1 editor: preview, timeline, in/out trimming, and converting unplayable MOV files to MP4.

YouTube links can be **previewed** in YouTube's own player. The app does not download from YouTube or bypass DRM or access restrictions; users are told to upload a copy they own or are allowed to use.

## AI karaoke

### Model

| | |
| --- | --- |
| Model | **UVR-MDX-NET-Inst_HQ_4** (MDX-Net architecture), from the Ultimate Vocal Remover project |
| File | `UVR-MDX-NET-Inst_HQ_4.onnx`, 59,074,342 bytes, SHA-256 `3c4b5b9b…c3c9c8`, from the Hugging Face mirror `aaatmy/uvr-mdx-net-onnx` |
| Licence | UVR's code is MIT. The weights are described as MIT in UVR's README, which asks for credit to Anjok07 and aufr33; there is no separate licence file for the weights. The credit is shown in the app. |
| Graph | ONNX opset 13. Input `input` and output `output`, both float32 `[1, 4, 2560, 256]`. Plain ops only (Conv, BatchNorm, MatMul, ConvTranspose and so on), with no STFT or complex ops inside the graph. |
| Output | The instrumental spectrogram. Vocals are computed as `mix − instrumental`. |

Why this model and not Demucs: the HTDemucs ONNX exports we checked are 126–316 MB. The single-file export failed to load in ONNX Runtime Web with an out-of-memory error (`bad_alloc`). The browser-proven build is 21 chained graphs that need an external STFT. A 59 MB, single-graph instrumental model was the realistic choice.

### Split, half-precision model (smooth on phones)

`scripts/build-model.py` (`npm run models`; run automatically by the deploy workflow) turns the 59 MB original into:
- **Two versions:**
  - **fp16 (half precision), 29.6 MB:** used on graphics chips that support `shader-f16`.
  - **fp32, 59.1 MB:** used for the CPU and older GPUs.
- **21 pieces per version,** cut where the compute balances out (at most about 40 GFLOP per piece; the largest single operation is about 40 GFLOP).
- **A tiny `flush.onnx`.**
- **A `manifest.json`** listing each piece's size, SHA-256, inputs and outputs.

**Why it's split.** On phones the graphics chip that runs the AI also draws the screen. As one model run, each 6 s chunk kept the GPU busy for seconds, which froze the phone. The worker now:
1. runs the pieces one at a time, keeping intermediate values on the GPU;
2. after each piece, runs the flush model with its result read back. ONNX Runtime only submits GPU work in batches of 16 operations, so this forces the queued work to be submitted and finished, and gives a real pause point;
3. on phones, rests 32 ms per piece so the screen can redraw.

**Measured on the development laptop (Intel Iris Xe, WebGPU):**

| | Longest single GPU step (≈ longest screen freeze) | Time per 5.9 s chunk |
| --- | --- | --- |
| Original single model, fp32 | 2,550 ms | 2.55 s |
| Split, fp16 | **137 ms** (steps 31–137 ms) | **1.81 s** |

**Verified:**
- The fp32 pieces chained together reproduce the original model **exactly**: a max difference of 0.0, checked on every build.
- On a sung part of the test song, fp16 GPU karaoke differs from fp32 CPU karaoke by −43 dB, about 41 dB below the voice being removed.
- Phones haven't been measured. Expect the same pattern, with somewhat slower steps.

### Pipeline (`src/lib/ai/`)

- **STFT/iSTFT in TypeScript.** n_fft 5120, hop 1024, periodic Hann window, `center=True` with reflect padding, matching `torch.stft`. The 5120-point FFT is a mixed-radix implementation (5 × 1024). Left and right are transformed together in one complex FFT.
- **Tensor layout.** `[L.re, L.im, R.re, R.im] × 2560 bins × 256 frames`, as in UVR's reference code. The top bin is dropped going in and zero-filled coming out.
- **Chunking.** 261,120-sample chunks (5.9 s). 2,560 samples are discarded at each chunk edge, as UVR does. Neighbouring chunks also overlap by 16,384 samples (0.37 s) and are cross-faded, so there are no seams. A test checks that differing chunks blend without any step.
- **Level.** UVR's compensation factor (1.019) is applied to the model's stem. If a stem would go past full scale (a loud master can overshoot slightly), it is scaled down just enough, so a WAV export never hard-clips.
- **Off the main thread.** Everything runs in `separator.worker.ts`. Cancelling terminates the worker, which frees all of its memory. After a successful run the model is unloaded (it uses about 1 GB).
- **Download and cache.** The model pieces come from this site (`public/models/`, built at deploy time from the Hugging Face original). They download once with progress, each piece is checked against its SHA-256, and they are stored in Cache Storage (`karaoke-studio-models-v2`) for later visits. The older single-file cache is deleted.

### Device check

The app never says AI works on this device until a real test inference has produced valid audio there.

1. **Quick check, no download** (`capability.ts`):
   - WebAssembly and SIMD support.
   - Web Workers and the Cache API.
   - Whether a WebGPU adapter is available.
   - `navigator.deviceMemory`: under 2 GB blocks AI, under 4 GB shows a warning.
   - Free storage space.
2. **Real test.** The worker:
   - loads the model on **WebGPU**, then runs one full synthetic chunk through STFT → model → iSTFT;
   - checks that the output contains only valid numbers and is a plausible level;
   - if any of that fails, retries on the **CPU** (WASM backend) and records why the GPU wasn't used.
3. **Estimate.** The measured time per chunk gives an estimate for the actual song.
   - **"Supported"** if the estimate is no more than about 1.2 × the song length (minimum 90 s).
   - **"Supported with reduced performance"** otherwise. In that case the user must confirm before processing starts, or can switch to Basic Karaoke.

The UI uses these states: *checking device compatibility*, *AI supported*, *AI supported with reduced performance*, *AI unavailable*, *model downloading*, *model ready*, *processing*, *processing completed* and *processing failed*. Basic Karaoke is offered whenever AI is unavailable or fails.

### Measured on the development machine (Chromium, Intel Iris Xe iGPU, 16 GB)

| | Time per 5.9 s chunk | 3-minute song (estimate) |
| --- | --- | --- |
| WebGPU | ≈ 2.5 s | ≈ 1.3 min |
| WASM (CPU, 1 thread) | ≈ 21.6 s | ≈ 12 min, shown as "reduced performance" |

- The model download took about 4 s on this connection.
- A 40 s test song was separated in 20 s on WebGPU.
- Seams between chunks were no larger than normal sample-to-sample changes.

### Real-song test (2026-12-08)

The user listened to the AI karaoke WAV of this song and confirmed it was clean. Portion fixes were measured on a 40 s excerpt:
- volume −6 dB came out as exactly −6.00 dB;
- *Original song here* matched the original exactly;
- *Remove more voice here* changed the already-clean part by only −42 dB, because there was almost nothing left to remove.

The test song was a 5:56 Malayalam choir/band song with stereo AAC audio at 44.1 kHz, imported as an MP4 video. It was processed through the app's normal flow.

- **Speed:** AI karaoke took 2 min 54 s on WebGPU, about 2× faster than real time. Basic Karaoke took 0.7 s.
- **Levels in dB:**

  | Section | Original | AI karaoke | AI vocals | Basic karaoke |
  | --- | --- | --- | --- | --- |
  | Instrumental intro / breaks | −13.5 to −14.5 | **unchanged** | **−51 to −53** (near silence) | −17 (instruments cut) |
  | Sung verses | −12.3 | −17.0 | −14.4 | −16.1 |

- **Spectrograms of a sung passage:**
  - The voice's vibrato harmonics are gone from the AI karaoke, while drum hits and sustained instrument notes remain.
  - The AI vocal stem contains the voice with little drum bleed.
  - Basic Karaoke mostly removed the centred drums and left much of the loud vocal. This is the expected weakness of centre cancellation.

Quality was judged from these measurements and spectrograms, not by listening. Some reverb or backing-vocal residue is typical for MDX-Net, so listen before a performance.

## Basic karaoke (no AI)

`src/lib/dsp/basicKaraoke.ts`

Lead vocals are usually mixed in the centre of a stereo recording. Basic Karaoke subtracts the centre (`(L+R)/2`), but only inside a "voice band". Content below *Keep the bass below* (default 160 Hz), and optionally above *Keep cymbals above*, is left alone.

- Zero-phase filtering (filtfilt) makes the band split exact, so centred bass and kick drum are kept.
- **Vocal removal** sets the strength from 0–100 %.
- **Left only / Right only** helps old recordings that have the singer on one side.
- Mono files are detected and the user is warned, because there is no stereo difference to work with.

This **cannot** remove vocals perfectly. Reverb, stereo backing vocals, and any centred instruments in the voice band (often snare, sometimes guitar) are reduced too, and half of every hard-panned instrument leaks into the other side. The UI says this plainly.

## Install as an app

The site is an installable web app (PWA): `public/manifest.webmanifest`, icons in `public/icons/` (rendered from `scripts/icons/*.svg`), and the service worker `public/sw.js`.

- **Service worker.** It is registered in production only. It keeps the app working offline (network-first for pages, cache-first for hashed assets, the FFmpeg engine and icons) and never caches user media or the AI model; the AI worker keeps its own verified cache.
- **Install card.** On Android and desktop Chromium, a small top-right card offers **Install**, using the browser's install prompt captured in `src/lib/install.ts`. Closing it hides it for that visit only, so it comes back on the next load.
- **Install button.** An **Install app** button stays in the top bar whenever installing is possible.
- **iPhone and iPad.** Both the card and the button explain *Share → Add to Home Screen*.

## Design

The **"Midnight aurora"** design system lives in `src/index.css`, and its primitives in `src/components/ui.tsx`. Screens compose these rather than styling raw elements, so the whole look can change in one place.

- **Tokens.** Cool near-black neutrals (`ink-*`); a coral → pink → violet accent gradient (`bg-accent`, `text-accent`); teal for success (`tide-*`); amber and red for warnings and errors. Card and control radii and soft ambient shadows (`--shadow-soft`, `--shadow-lift`, `--shadow-glow`) are tokens too.
- **Surfaces.** `glass` (elevated card), `glass-strong` (hero and main-action areas), `well` (recessed areas such as inputs, segmented controls and the waveform) and `ring-accent` (gradient border).
- **Primitives.**
  - `Button`: variants primary (gradient), secondary (glass), subtle, ghost and danger; sizes sm, md and lg.
  - `Panel`, `PageHeading` (gradient eyebrow, title, description), `Badge`, `Notice`, `ProgressBar` (gradient, with a shimmer when the progress is unknown), `Segmented`, `Field`, `Hint`, `SliderField`.
  - `sliderFill()`: a gradient track for any range input.
- **Typography.** Inter Variable for the interface and JetBrains Mono Variable for timecodes. Both are bundled through `@fontsource-variable` (OFL), so no font requests leave the site.
- **Performance.** The glass look comes from layered translucency over a static ambient background; there is no `backdrop-filter`. The GPU that draws the page also runs the AI, so blur would cost smoothness on phones. The only infinite animations are the indeterminate progress shimmer and the idle "next step" border, and `prefers-reduced-motion` turns animations off.

## Setup

Requires Node **20.19+** (or 22.12+) and npm.

```bash
npm install        # also copies the FFmpeg core into public/ffmpeg (postinstall)
npm run dev        # http://localhost:5210
npm test           # unit tests (Vitest)
npm run typecheck
npm run build      # static site in dist/
npm run preview    # serve dist/ on http://localhost:4210
```

If `public/ffmpeg/` is ever missing, run `node scripts/copy-runtime.mjs`.

## Deployment (static hosting)

`npm run build` produces a self-contained `dist/` folder of about 60 MB. Asset paths are relative, so it works from a domain root or a sub-folder.

- **Netlify / Vercel:** build command `npm run build`, publish directory `dist`.
- **GitHub Pages:** this repo deploys automatically. `.github/workflows/deploy.yml` installs dependencies, runs the tests, builds, and publishes `dist/` on every push to `main`. In *Settings → Pages*, set *Source* to *GitHub Actions*.
- **Any static server / S3 / nginx:** upload `dist/` and serve `.wasm` as `application/wasm`.

Notes:
- **No special headers are needed.** Both FFmpeg and ONNX Runtime run single-threaded, so the site doesn't need cross-origin isolation (COOP/COEP), and the YouTube embed keeps working.
- **Optional speed-up for CPU-only devices.** Serving with `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` turns on multi-threaded WASM inference; the worker then uses up to 4 threads. This breaks the YouTube embed.
- **Large files.** `ffmpeg-core.wasm` (31 MB) and ONNX Runtime's `.wasm` (29.5 MB) are each over Cloudflare Pages' 25 MiB per-file limit. Use Netlify, Vercel, GitHub Pages or S3.
- **The AI model** is served from the site itself (`public/models/mdx-inst-hq4/`). The build creates it with `npm run models`, which needs Python 3 and `pip install -r scripts/requirements-model.txt`, and downloads the original from Hugging Face once. The GitHub Actions workflow does this automatically. Without it, AI karaoke reports that the model list can't be loaded, and Basic Karaoke still works.

## Architecture

```
src/
  lib/                        # processing only, no React
    ai/                       # AI separation
      model.ts                # model facts (URL, hash, STFT params, licence)
      capability.ts           # download-free environment checks
      fft.ts, stft.ts         # mixed-radix FFT + torch-compatible STFT/iSTFT
      chunking.ts             # chunk plan, trimming, cross-fade assembly
      separator.worker.ts     # download/cache/verify, WebGPU→WASM test, inference
      separatorClient.ts      # worker wrapper, cancel, time estimate
    dsp/
      filters.ts              # biquad + zero-phase filtfilt
      basicKaraoke.ts         # centre-channel vocal reduction
      edit.ts                 # non-destructive edit model + renderer
      analysis.ts             # peak, stereo width, silence, abrupt-ending checks
    audio/abPlayer.ts         # Web Audio A/B player (synced switching)
    ffmpeg/                   # FFmpeg.wasm client + pure argument builders
    media/                    # formats, decode, probe, WAV (16/24-bit), peaks, timecodes, YouTube ids
    workers/                  # DSP worker: peaks, WAV, Basic Karaoke, edit render, analysis
  state/                      # reducer (incl. undo/redo), import, AI state machine, peaks cache
  screens/                    # Home, Karaoke, Prepare, Video (editor), Download
  components/                 # waveform, transport, UI primitives, icons
```

- **Workers.**
  - FFmpeg runs in its own worker.
  - The DSP worker handles waveform peaks, WAV encoding, Basic Karaoke, edit rendering and analysis.
  - The AI worker runs the model.
  - The UI thread only draws and plays audio.
- **Memory cleanup.**
  - Object URLs are revoked when replaced.
  - FFmpeg temp files are deleted after every job.
  - The AI worker is terminated after processing or when cancelled.
  - Closing or replacing a file drops all of its buffers.
- **Undo history.** History merges rapid slider moves and marker drags (same control, within 1.5 s) into one undo step.

## Tests

`npm test` runs about 130 unit tests covering:
- format detection;
- timecodes;
- the WAV encoder (16/24-bit);
- waveform peaks;
- filenames;
- YouTube id parsing;
- FFmpeg argument builders, including audio replacement and every audio format;
- the FFT (against a naive DFT);
- STFT round-trips;
- chunk planning and seamless assembly;
- filters;
- Basic Karaoke;
- silence and abrupt-ending detection;
- every edit operation and the renderer;
- reducer routing, undo/redo and history merging.

These were tested by hand in Chromium, against both the dev server and the production build:
- the AI path on WebGPU and on CPU;
- cancelling;
- the device check;
- the model cache;
- all audio export formats;
- video export with the karaoke soundtrack, checking that the centre channel is gone and that a trimmed range stays in sync;
- the competition editing tools;
- undo/redo;
- phone-width layout.

**Not tested:** Firefox and Safari. WebGPU there is newer, and Safari has no `deviceMemory`, so it gets no memory warning; the device test still guards against failure.

## Limitations

- **AI quality** was checked on one real song with measurements and spectrograms (see above), not by ear and not across genres. Expect typical MDX-Net behaviour: strong vocal removal, with some reverb or backing vocals possibly left behind.
- **AI speed depends on the device.** On CPU-only devices it is much slower than real time. The model needs about 1–1.5 GB of free RAM while it runs.
- **Phones.** AI works a phone very hard. The phone's graphics chip also draws the screen, so the phone can feel slow, get warm, or freeze for a few seconds at a time while AI runs. To make this predictable:
  - AI never starts automatically on phones.
  - The AI card lists what AI needs (RAM, storage, graphics chip, time) and shows a phone warning.
  - After the quick test, processing waits for *Start on this phone*, with *Use Basic Karaoke instead* offered alongside.
  - During processing, the app keeps the screen awake (Wake Lock) and pauses 250 ms between pieces so the screen can keep updating.
- **Mono recordings.** Basic Karaoke can't separate the voice; AI usually can.
- **Video.** Competition edits (cuts, fades, volume) apply to audio downloads only. The video soundtrack uses the karaoke track over the range set on the Video screen.
- **Browser re-encoding is slow.** Single-threaded x264/VP8 runs at or below real time. Use the *Fast* option or shorter clips for long videos. *Fast* cuts snap to keyframes.
- **File size.** FFmpeg.wasm limits inputs to about 2 GB. Decoded audio takes about 21 MB per stereo minute, plus the same again for each of the karaoke and vocal tracks.
