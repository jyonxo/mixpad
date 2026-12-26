# MixPad

A 16-pad controller, step sequencer and mini studio that runs in the browser and deploys as a Cloudflare Worker. It works on desktop and on iPhone and iPad, installs to the Home Screen and runs offline.

## Run and deploy

```sh
npm install
npm run dev      # http://localhost:8787
npm run deploy   # wrangler deploy (run `npx wrangler login` first)
```

There is no build step: `public/` is served as static assets (see `wrangler.jsonc`). With Workers Builds connected to this repository, the default deploy command `npx wrangler deploy` is all it needs.

## What's in it

- **Pads:** 14 banks of 16 (Drums, 808, Percussion, Bass, Piano, Keys, Lead, Pads, Strings, Guitar, Mallets, Winds, FX, My Sounds), octave up/down, kit pitch, a 16 pitches mode, note repeat, tap-position velocity, choke groups.
- **Piano view:** two octaves of keys in place of the pads, with octave up/down, slide between keys, recording into the sequencer, and a full width mode in landscape and on desktop.
- **Instruments:** 51 instruments playable in 8 scales, any root and octave, picked from a searchable list. Tabs are named after their instrument, you can add up to 6 more, and all of them are on screen on every device, plus 58 drum, percussion and effect sounds. All are generated in code.
- **Sound shaping:** pitch, fine tune, filter frequency and resonance, volume, pan, attack, release, trim, reverse, reverb and echo.
- **Sequencing:** patterns A–H of 1–4 bars, live recording with count-in and quantize, step grid, swing, metronome, song chaining. Paste can add to or replace a pattern, anything that removes notes asks first, and every project edit can be undone and redone (until you reload or switch projects).
- **Import and export:** project files (including your samples), WAV, MIDI, audio files and microphone recording into pads.
- **Visuals:** live scope and spectrum, waveform on each pad, trim editor with playhead, colour per instrument.
- **Extras:** performance filter pad, solo and mute from the step grid or the mixer (whole instruments or single drum sounds), USB MIDI controllers (where the browser supports Web MIDI), autosave on the device.

Keys: `ZXCV` `ASDF` `QWER` `1234` play pads, `Space` play/stop, `Shift+R` record, `-`/`=` pitch down/up (in piano view the `Z` and `Q` rows are the two octaves), `Ctrl/Cmd+Z` undo.

## iOS behaviour

| Problem | What MixPad does |
| --- | --- |
| No sound until you interact | Unlocks audio on the first touch or key |
| Ringer switch mutes web audio | Declares a media playback session (silent `<audio>` fallback on older iOS) |
| Sound dies after a call, Siri or app switch | Resumes on return or the next touch, and rebuilds a frozen audio context |
| Audio stops when the screen locks | **Lock play** renders the loop or song and plays it as ordinary media with lock-screen controls |

**Lock play** is a snapshot: after editing, stop it and start it again. Live pads can't play while Safari is in the background. There may be a very short gap where the file loops (at least a minute apart).

## Data

Projects and samples are stored in the browser (IndexedDB) on that device only. Nothing is uploaded. Browsers can clear site data, so export a project file for anything you want to keep.

## Development

```sh
npm test          # unit tests for sound generation, data model, timing and file formats
npm run test:e2e  # browser test against wrangler dev (needs Playwright with Chromium)
```

| Path | Contents |
| --- | --- |
| `public/js/dsp.js`, `kits.js` | Sound synthesis and default banks |
| `public/js/engine.js`, `transport.js`, `render.js` | Web Audio voices, sequencer, offline mixdown |
| `public/js/audio-session.js`, `background.js` | iOS handling and lock-screen playback |
| `public/js/project.js`, `storage.js` | Project model, validation, persistence |
| `public/js/app.js`, `ui/` | Interface |

`scripts/icons.mjs` regenerates the PNG icons from `public/icons/icon.svg`. Bump `CACHE` in `public/sw.js` if you remove or rename files.
