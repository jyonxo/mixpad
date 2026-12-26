// Browser smoke test against `wrangler dev` (or any URL in MIXPAD_URL).
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const url = process.env.MIXPAD_URL ?? 'http://127.0.0.1:8787';
const shots = process.env.SHOTS ?? 'test-results';
await mkdir(shots, { recursive: true });

let server;
if (!process.env.MIXPAD_URL) {
  server = spawn('npx', ['wrangler', 'dev', '--port', '8787', '--ip', '127.0.0.1'], { stdio: 'ignore', detached: true });
  for (let i = 0; i < 60; i++) {
    if (await fetch(url).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 500));
  }
}

const browser = await chromium.launch({
  args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
});

async function open(options) {
  const context = await browser.newContext({ acceptDownloads: true, permissions: ['microphone'], ...options });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  // Count the sounds that actually reach the audio engine.
  await page.addInitScript(() => {
    window.started = 0;
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.buffer?.length > 1 && this.context.constructor.name === 'AudioContext') window.started += 1;
      return start.apply(this, args);
    };
  });
  await page.goto(url);
  await page.waitForSelector('.pad');
  return { context, page, errors };
}

const started = (page) => page.evaluate(() => window.started);
const step = async (name, fn) => { await fn(); console.log(`ok - ${name}`); };

async function save(page, action) {
  await page.click('#projectBtn');
  await page.click(`[data-act="${action}"]`);
  await page.waitForSelector('#download:not([hidden])', { timeout: 30_000 });
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#download button')]);
  const bytes = await readFile(await download.path());
  await page.click('[aria-label="Close"]');
  return { name: download.suggestedFilename(), bytes };
}

try {
  const desktop = await open({ viewport: { width: 1366, height: 860 } });
  const { page } = desktop;

  await step('pads make sound from pointer and keyboard', async () => {
    await page.click('[aria-label^="Pad 1:"]');
    await page.keyboard.press('x');
    assert.equal(await started(page), 2);
  });

  await step('transport plays the demo pattern', async () => {
    const before = await started(page);
    await page.click('#playBtn');
    await page.waitForTimeout(1500);
    assert.ok(await started(page) > before + 8);
    assert.match(await page.textContent('#position'), /^A · /);
    assert.equal(await page.locator('#grid .ruler i.now').count(), 1);
    await page.screenshot({ path: `${shots}/desktop.png` });
    // A two-bar pattern highlights the bar that is playing and follows it.
    await page.locator('#patterns button').nth(1).click();
    await page.waitForSelector('#pages button.playing:has-text("Bar 1")');
    await page.waitForSelector('#pages button.playing:has-text("Bar 2")', { timeout: 8000 });
    assert.match(await page.textContent('#grid .ruler span'), /Bar 2 of 2/);
    // The ruler is one row, lined up with the step columns below it.
    const xs = (selector) => page.locator(selector).evaluateAll((ns) => ns.map((n) => Math.round(n.getBoundingClientRect().x)));
    assert.deepEqual(await xs('#grid .ruler i'), (await xs('#grid .track .cell')).slice(0, 16));
    assert.ok((await page.locator('#grid .ruler').boundingBox()).height < 40);
    await page.screenshot({ path: `${shots}/bar2.png` });
    await page.locator('#patterns button').nth(0).click();
    await page.waitForSelector('#patterns button:nth-child(1)[aria-pressed="true"]', { timeout: 8000 });
    await page.click('#playBtn');
    const stopped = await started(page);
    await page.waitForTimeout(500);
    assert.equal(await started(page), stopped);
  });

  await step('grid edit and undo', async () => {
    const count = () => page.locator('#grid .cell.on').count();
    const before = await count();
    await page.locator('#grid .track').first().locator('.cell').nth(1).click();
    assert.equal(await count(), before + 1);
    await page.click('#undoBtn');
    assert.equal(await count(), before);
  });

  await step('paste asks first, can add or replace, and undo/redo cover it', async () => {
    const on = () => page.locator('#grid .cell.on').count();
    const open = (i) => page.locator('#patterns button').nth(i).click();
    const choose = async (label) => {
      await page.waitForSelector('#confirm[open]');
      await page.click(`#confirm button:has-text("${label}")`);
    };
    const a = await on();
    await page.click('#copyBtn');
    await open(4);
    await page.click('#pasteBtn');
    await choose('Paste');
    assert.equal(await on(), a);
    // Give E something of its own, then add A on top of it again.
    await page.locator('#grid .track').first().locator('.cell').nth(1).click();
    const e = await on();
    await page.click('#pasteBtn');
    assert.match(await page.textContent('#confirmText'), /already has .* notes/);
    await page.screenshot({ path: `${shots}/paste.png` });
    await choose('Cancel');
    assert.equal(await on(), e);
    await page.click('#pasteBtn');
    await choose('Add to E');
    assert.equal(await on(), e, 'adding keeps the extra note');
    await page.click('#pasteBtn');
    await choose('Replace E');
    assert.equal(await on(), a);
    await page.click('#undoBtn');
    assert.equal(await on(), e);
    await page.click('#redoBtn');
    assert.equal(await on(), a);
    await page.click('#clearBtn');
    await choose('Clear E');
    assert.equal(await on(), 0);
    await page.keyboard.press('Control+z');
    assert.equal(await on(), a);
    // Tempo is covered too.
    await page.click('#tempoUp');
    await page.click('#undoBtn');
    assert.equal(await page.inputValue('#tempo'), '92');
    await page.click('#clearBtn');
    await choose('Clear E');
    await open(0);
    assert.equal(await on(), a, 'pattern A was never touched');
  });

  await step('solo and mute from the sequence grid change what is heard', async () => {
    const level = () => page.evaluate(async () => {
      const g = document.querySelector('#scope');
      // Count lit pixels in the lower half of the spectrum display over a bar.
      let total = 0;
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 90));
        const { data } = g.getContext('2d').getImageData(0, g.height / 2, g.width, g.height / 2);
        for (let a = 3; a < data.length; a += 4) if (data[a] > 0 && data[a] < 100) total += 1;
      }
      return total;
    });
    await page.click('#playBtn');
    const all = await level();
    for (const name of ['Drums', 'Synth Bass']) await page.click(`[aria-label="Mute ${name}"]`);
    await page.waitForTimeout(3000);
    const none = await level();
    assert.ok(none < all * 0.2, `muting everything left ${none} of ${all}`);
    await page.locator('#grid ~ * .clear-solo, .row .clear-solo').first().click();
    await page.click('[aria-label="Solo Kick"]');
    assert.equal(await page.locator('#grid .track.silent').count(), await page.locator('#grid .track').count() - 1);
    assert.ok(await level() > 0, 'a soloed kick should still be heard');
    await page.screenshot({ path: `${shots}/solo.png` });
    await page.click('[data-tab="fx"]');
    await page.click('[data-tab="seq"]');
    await page.click('.row .clear-solo');
    assert.equal(await page.locator('#grid .silent').count(), 0);
    await page.click('#playBtn');
  });

  await step('live recording adds notes to an empty pattern', async () => {
    await page.locator('#patterns button').nth(2).click();
    await page.click('#recBtn');
    await page.waitForTimeout(2900); // one bar count-in at 92 BPM
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('z');
      await page.waitForTimeout(330);
    }
    await page.click('#playBtn');
    assert.ok(await page.locator('#grid .cell.on').count() >= 2);
  });

  await step('pitch up/down and 16 pitches', async () => {
    await page.click('.banks button[data-bank="mallets"]');
    const first = () => page.textContent('[aria-label^="Pad 1:"] b');
    assert.equal(await first(), 'C4');
    await page.click('#pitchUp');
    assert.equal(await first(), 'C5');
    await page.keyboard.press('Minus');
    await page.keyboard.press('Minus');
    assert.equal(await first(), 'C3');
    await page.click('.banks button[data-bank="drums"]');
    await page.click('#pitchUp');
    assert.match(await page.textContent('#pitchLabel'), /\+1 st/);
    await page.click('#pitchDown');
    await page.click('[aria-label^="Pad 2:"]');
    await page.click('#levelsBtn');
    assert.equal(await page.textContent('[aria-label^="Pad 5:"] b'), '0 st');
    assert.equal(await page.textContent('[aria-label^="Pad 16:"] b'), '+11 st');
    // Record a high hit into an empty pattern and find its pitch in the grid.
    await page.locator('#patterns button').nth(3).click();
    await page.click('#recBtn');
    await page.waitForTimeout(2900);
    await page.click('[aria-label^="Pad 8:"]');
    await page.waitForTimeout(200);
    await page.click('#playBtn');
    assert.equal(await page.locator('#grid .cell.on').first().textContent(), '+3');
    await page.screenshot({ path: `${shots}/levels.png` });
    await page.click('#levelsBtn');
    await page.locator('#patterns button').nth(0).click();
  });

  await step('picked instruments get tabs of their own, named after them', async () => {
    const clipped = await page.locator('#banks').evaluate((n) => n.scrollWidth - n.clientWidth);
    assert.ok(clipped <= 0, `bank row hides ${clipped}px`);
    const tabs = () => page.locator('.banks button').evaluateAll((ns) => ns.map((n) => n.getAttribute('aria-label')));
    const pick = async (name, answer) => {
      await page.click('#instrumentsBtn');
      await page.click(`#instrumentList button:text-is("${name}")`);
      if (answer) await page.click(`#confirm button:has-text("${answer}")`);
      await page.waitForSelector(`.banks button[aria-label="${name}"][aria-pressed="true"]`);
      assert.match(await page.textContent('#pitchLabel'), new RegExp(`^${name} `));
    };
    await pick('Violin');
    await pick('Cello', 'New tab');
    await pick('Harp', 'New tab');
    for (const n of ['Violin', 'Cello', 'Harp']) assert.ok((await tabs()).includes(n), `${n} tab`);
    assert.equal((await tabs()).length, 16);
    await page.click('#undoBtn');
    assert.equal((await tabs()).length, 15);
    await page.click('#redoBtn');
    await pick('Trumpet', 'Replace Flute');
    assert.ok(!(await tabs()).includes('Flute'));
    await page.click('[data-tab="sound"]');
    await page.click('.banks button[aria-label="Harp"]');
    await page.click('button:has-text("Remove this tab")');
    await page.click('#confirm button:has-text("Remove tab")');
    assert.ok(!(await tabs()).includes('Harp'));
    await page.selectOption('[aria-label="Instrument"]', 'sax').catch(() => {});
    await page.click('[data-tab="seq"]');
    await page.click('#instrumentsBtn');
    await page.screenshot({ path: `${shots}/instruments.png` });
    await page.fill('#instrumentSearch', 'vio');
    assert.equal(await page.locator('#instrumentList button').count(), 1);
    await page.click('#instruments [aria-label="Close"]');
    await page.screenshot({ path: `${shots}/tabs.png` });
    await page.click('.banks button[data-bank="drums"]');
  });

  await step('piano view: play, slide, shift octaves and record', async () => {
    await page.click('#pianoBtn'); // from Drums, which jumps to the Piano bank
    assert.equal(await page.getAttribute('.banks button[aria-pressed="true"]', 'data-bank'), 'piano');
    assert.equal(await page.locator('#piano .key').count(), 26);
    assert.equal(await page.locator('#pads').isVisible(), false);
    let before = await started(page);
    await page.locator('#piano .key[aria-label="E4"]').click();
    assert.equal(await started(page), before + 1);
    // Sliding along the lower row plays each key passed over.
    const from = await page.locator('#piano .key[aria-label="D4"]').boundingBox();
    const to = await page.locator('#piano .key[aria-label="A4"]').boundingBox();
    before = await started(page);
    await page.mouse.move(from.x + from.width / 2, from.y + from.height - 8);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height - 8, { steps: 30 });
    await page.mouse.up();
    assert.equal(await started(page), before + 5);
    assert.equal(await page.locator('#piano .key.down').count(), 0);
    await page.screenshot({ path: `${shots}/piano.png` });
    await page.click('#fullBtn');
    assert.ok((await page.locator('#piano').boundingBox()).width > 1300);
    await page.screenshot({ path: `${shots}/desktop-full.png` });
    // Pads bring the panels back by themselves; the choice returns with the keys.
    await page.click('.banks button[data-bank="drums"]');
    assert.equal(await page.locator('.side').isVisible(), true);
    await page.click('.banks button[data-bank="piano"]');
    assert.equal(await page.locator('.side').isVisible(), false);
    await page.click('#fullBtn');
    await page.click('#pitchUp');
    assert.equal(await page.locator('#piano .key[aria-label="C4"]').count(), 0);
    assert.match(await page.textContent('#pitchLabel'), /C5 to C7/);
    await page.click('#pitchDown');
    await page.click('#pitchDown');
    assert.match(await page.textContent('#pitchLabel'), /C3 to C5/);
    await page.click('#pitchUp');
    await page.locator('#patterns button').nth(5).click();
    await page.click('#recBtn');
    await page.waitForTimeout(2900);
    await page.keyboard.down('KeyQ'); // C5
    await page.waitForTimeout(400);
    await page.keyboard.up('KeyQ');
    await page.click('#playBtn');
    assert.equal(await page.locator('#grid .track:has-text("Piano C5") .cell.on').count(), 1);
    // Kits still use pads, and the choice is remembered for melody banks.
    await page.click('.banks button[data-bank="drums"]');
    assert.equal(await page.locator('#pads').isVisible(), true);
    await page.click('.banks button[data-bank="strings"]');
    assert.equal(await page.locator('#piano').isVisible(), true);
    await page.click('#pianoBtn');
    assert.equal(await page.locator('#pads').isVisible(), true);
    await page.click('.banks button[data-bank="drums"]');
    await page.locator('#patterns button').nth(0).click();
  });

  await step('sound editing: instrument, pitch, waveform trim', async () => {
    await page.click('.banks button[data-bank="keys"]');
    await page.click('[data-tab="sound"]');
    await page.selectOption('[aria-label="Instrument"]', 'guitar');
    await page.fill('input[aria-label="Pitch"]', '5');
    assert.match(await page.textContent('#soundControls'), /\+5 st/);
    const box = await page.locator('#wave').boundingBox();
    await page.mouse.move(box.x + 2, box.y + 40);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.2, box.y + 40);
    await page.mouse.up();
    await page.screenshot({ path: `${shots}/sound.png` });
  });

  await step('microphone recording lands on a pad', async () => {
    await page.click('.banks button[data-bank="user"]');
    await page.click('[aria-label^="Pad 1:"]');
    await page.click('button:has-text("Record mic")');
    await page.waitForSelector('button:has-text("Stop recording")');
    await page.waitForTimeout(900);
    await page.click('button:has-text("Stop recording")');
    await page.waitForFunction(() => document.querySelector('[aria-label^="Pad 1: Mic"]'));
  });

  await step('song, mixer and FX tabs', async () => {
    await page.click('[data-tab="song"]');
    assert.equal(await page.locator('#songList li').count(), 4);
    await page.click('#songModeBtn');
    await page.click('#playBtn');
    await page.waitForTimeout(600);
    assert.equal(await page.locator('#songList li.now').count(), 1);
    await page.click('[data-tab="fx"]');
    const xy = await page.locator('#xy').boundingBox();
    await page.mouse.move(xy.x + 30, xy.y + 30);
    await page.mouse.down();
    await page.mouse.up();
    await page.locator('.strip button:has-text("Mute")').first().click();
    await page.screenshot({ path: `${shots}/mix.png` });
    await page.click('#playBtn');
  });

  let project;
  await step('export project, WAV and MIDI', async () => {
    project = await save(page, 'export');
    assert.match(project.name, /\.mixpad\.json$/);
    const json = JSON.parse(project.bytes);
    assert.equal(json.format, 'mixpad');
    assert.equal(json.samples.length, 1);
    const wav = await save(page, 'wav-song');
    assert.equal(wav.bytes.toString('ascii', 0, 4), 'RIFF');
    let peak = 0;
    for (let i = 44; i + 1 < wav.bytes.length; i += 2) peak = Math.max(peak, Math.abs(wav.bytes.readInt16LE(i)));
    assert.ok(peak > 3000, `WAV is too quiet: ${peak}`);
    const midi = await save(page, 'midi');
    assert.equal(midi.bytes.toString('ascii', 0, 4), 'MThd');
  });

  await step('import restores the project and its recording, and it persists', async () => {
    const fresh = await open({ viewport: { width: 1366, height: 860 } });
    await fresh.page.click('#projectBtn');
    await fresh.page.setInputFiles('#projectFile', { name: project.name, mimeType: 'application/json', buffer: project.bytes });
    await fresh.page.waitForSelector('#toast.show:has-text("imported")');
    await fresh.page.click('[aria-label="Close"]');
    for (let i = 0; i < 2; i++) {
      await fresh.page.click('.banks button[data-bank="user"]');
      await fresh.page.waitForSelector('[aria-label^="Pad 1: Mic"]:not(.empty)');
      await fresh.page.waitForTimeout(900);
      await fresh.page.reload();
      await fresh.page.waitForSelector('.pad');
    }
    assert.deepEqual(fresh.errors, []);
    await fresh.context.close();
  });

  await step('lock-screen play hands off to an audio element', async () => {
    await page.click('#bgBtn');
    await page.waitForSelector('#bgBtn:has-text("Stop lock play")', { timeout: 30_000 });
    await page.waitForTimeout(500);
    assert.equal(await page.evaluate(() => navigator.mediaSession.metadata.artist), 'MixPad');
    await page.click('#bgBtn');
    assert.equal(await page.textContent('#bgBtn'), 'Lock play');
  });

  assert.deepEqual(desktop.errors, []);

  for (const [label, device] of [['phone', 'iPhone 13'], ['small-phone', 'iPhone SE'], ['landscape', 'iPhone 13 landscape'], ['tablet', 'iPad (gen 7)']]) {
    await step(`${label} layout`, async () => {
      const { defaultBrowserType, ...profile } = devices[device];
      const m = await open(profile);
      await m.page.tap('[aria-label^="Pad 1:"]');
      assert.equal(await started(m.page), 1);
      // Everything needed to play must be on screen without scrolling.
      for (const selector of ['.banks button:first-child', '[aria-label^="Pad 1:"]', '[aria-label^="Pad 13:"]', '#playBtn', '#pitchUp', '#instrumentsBtn', '#pianoBtn']) {
        assert.ok(await m.page.locator(selector).evaluate((n) => {
          const r = n.getBoundingClientRect();
          return r.top >= 0 && r.bottom <= innerHeight && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('button') === n;
        }), `${selector} is not visible`);
      }
      const offScreen = await m.page.locator('.banks button').evaluateAll((buttons) => buttons.filter((b) => {
        const r = b.getBoundingClientRect();
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return hit?.closest('button') !== b || r.left < 0 || r.right > innerWidth || b.scrollWidth > b.clientWidth;
      }).map((b) => b.textContent));
      assert.deepEqual(offScreen, [], 'banks hidden or cut off');
      assert.ok((await m.page.locator('.pitch-bar').boundingBox()).height <= 36, 'pitch bar wraps');
      await m.page.tap('#instrumentsBtn');
      await m.page.screenshot({ path: `${shots}/${label}-instruments.png` });
      await m.page.tap('#instruments [aria-label="Close"]');
      const cut = await m.page.evaluate(async () => {
        const { defaultBanks, bankShort } = await import('/js/kits.js');
        const { INSTRUMENTS } = await import('/js/dsp.js');
        const tab = document.querySelector('.banks button[data-bank="bass"]');
        const label = tab.querySelector('.short');
        const before = label.textContent;
        const melody = defaultBanks().find((b) => b.kind === 'melodic');
        const bad = Object.keys(INSTRUMENTS).filter((instrument) => {
          label.textContent = bankShort({ ...melody, instrument });
          return getComputedStyle(label).display !== 'none' && label.getBoundingClientRect().width > tab.clientWidth;
        });
        label.textContent = before;
        return bad;
      });
      assert.deepEqual(cut, [], 'instrument names too wide for a tab');
      await m.page.tap('#pianoBtn');
      const sounds = await started(m.page);
      await m.page.tap('#piano .key[aria-label="C4"] >> nth=0');
      assert.equal(await started(m.page), sounds + 1);
      await m.page.screenshot({ path: `${shots}/${label}-piano.png` });
      // Upright screens are already full width, so there is no button.
      assert.equal(await m.page.locator('#fullBtn').isVisible(), label === 'landscape');
      if (label === 'landscape') {
          await m.page.tap('#fullBtn');
          const width = await m.page.evaluate(() => innerWidth);
          assert.ok((await m.page.locator('#piano').boundingBox()).width > width * 0.95, 'keys fill the width');
          assert.equal(await m.page.locator('.side').isVisible(), false);
          const tops = await m.page.locator('#piano .octave').evaluateAll((ns) => ns.map((n) => n.getBoundingClientRect().top));
          assert.equal(tops[0], tops[1], 'octaves side by side');
          const [low, high] = await Promise.all(['C4', 'B5'].map((n) => m.page.locator(`#piano .key[aria-label="${n}"]`).boundingBox()));
          assert.ok(low.x < high.x, 'low notes on the left');
          assert.equal(await m.page.locator('#piano .key[aria-label="C5"]:visible').count(), 1, 'one middle C');
          const rows = await m.page.locator('.banks button').evaluateAll((ns) => new Set(ns.map((n) => n.getBoundingClientRect().top)).size);
          assert.equal(rows, 1, 'tabs fit one row');
          assert.ok(high.y + 40 < await m.page.evaluate(() => innerHeight));
          const count = await started(m.page);
          await m.page.tap('#piano .key[aria-label="E5"]');
          assert.equal(await started(m.page), count + 1);
          await m.page.screenshot({ path: `${shots}/landscape-full.png` });
          await m.page.tap('#fullBtn');
          assert.equal(await m.page.locator('.side').isVisible(), true);
      }
      await m.page.tap('#pianoBtn');
      await m.page.tap('.banks button[data-bank="drums"]');
      const overflow = await m.page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(overflow <= 0, `page is ${overflow}px too wide`);
      await m.page.screenshot({ path: `${shots}/${label}.png` });
      assert.equal(await m.page.locator('.tabs button[aria-selected="true"]:visible').count(), 1);
      if (label === 'phone') {
        for (const tab of ['seq', 'sound', 'song', 'fx']) {
          await m.page.tap(`[data-tab="${tab}"]`);
          await m.page.screenshot({ path: `${shots}/${label}-${tab}.png` });
        }
        await m.page.tap('[data-tab="seq"]');
        await m.page.tap('[aria-label="Solo Snare"]');
        await m.page.tap('#playBtn');
        await m.page.waitForSelector('#grid .ruler i.now');
        await m.page.screenshot({ path: `${shots}/${label}-solo.png` });
      }
      assert.deepEqual(m.errors, []);
      await m.context.close();
    });
  }

  await step('works offline after the first visit', async () => {
    const o = await open({});
    await o.page.evaluate(() => navigator.serviceWorker.ready);
    await o.context.setOffline(true);
    await o.page.reload();
    await o.page.waitForSelector('.pad', { timeout: 10_000 });
    await o.context.close();
  });
} finally {
  await browser.close();
  if (server) process.kill(-server.pid);
}
