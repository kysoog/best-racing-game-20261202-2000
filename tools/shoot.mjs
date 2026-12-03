// The capture harness for the racing game.
//
// It serves game/ over http, drives headless Chromium through the DevTools
// protocol, waits for the page to raise window.__shotReady, and writes one
// JPEG per scene into screenshots/ plus a record of every frame in
// shots.json.
//
// The record is the proof. A shot tool exits 0 and writes a JPEG even when
// the page threw, so the bytes on disk say nothing by themselves: read the
// ready flag, the exception count and the simulation state for every frame.
//
//   node tools/shoot.mjs [--out screenshots] [--record shots.json] [--only race]

import { spawn } from 'node:child_process';
import { createReadStream, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');

const WIDTH = 1280;
const HEIGHT = 720;
const QUALITY = 92;

// The scenes to capture. The first by name is the cover the judge sees.
const SCENES = [
  { file: '1-start.jpg', scene: 'start', seed: 7 },
  { file: '2-race.jpg', scene: 'race', seed: 7 },
  { file: '3-finish.jpg', scene: 'finish', seed: 7 },
  { file: '4-results.jpg', scene: 'results', seed: 7 },
];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
};

// ---------------------------------------------------------------- the server

// A static server rooted at game/, refusing anything outside it.
function serve(root) {
  const served = resolve(root);
  const server = createServer((request, response) => {
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://127.0.0.1').pathname);
    } catch {
      response.writeHead(400).end('bad request');
      return;
    }
    if (pathname.endsWith('/')) pathname += 'index.html';
    const file = resolve(join(served, normalize(pathname)));
    if (file !== served && !file.startsWith(served + sep)) {
      response.writeHead(403).end('forbidden');
      return;
    }
    let size;
    try {
      const stats = statSync(file);
      if (!stats.isFile()) throw new Error('not a file');
      size = stats.size;
    } catch {
      response.writeHead(404).end('not found');
      return;
    }
    response.writeHead(200, {
      'content-type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'content-length': size,
      'cache-control': 'no-store',
    });
    createReadStream(file).pipe(response);
  });
  return new Promise((done, fail) => {
    server.on('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      done({
        url: `http://127.0.0.1:${address.port}`,
        close: () => new Promise((closed) => server.close(closed)),
      });
    });
  });
}

// ----------------------------------------------------------------- the browser

const CHROME_PATHS = [
  process.env.CHROME_BIN,
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
].filter(Boolean);

// Start headless Chromium and wait for it to print its DevTools address.
async function launchBrowser() {
  const binary = CHROME_PATHS.find(Boolean);
  if (!binary) throw new Error('no chromium binary found');
  const profile = mkdtempSync(join(tmpdir(), 'vulture-mesa-chrome-'));
  const child = spawn(binary, [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--enable-unsafe-swiftshader',
    '--disable-gpu',
    '--hide-scrollbars',
    '--mute-audio',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--force-device-scale-factor=1',
    `--window-size=${WIDTH},${HEIGHT}`,
    'about:blank',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });

  const endpoint = await new Promise((done, fail) => {
    let text = '';
    const timer = setTimeout(() => fail(new Error('chromium never reported a DevTools endpoint')), 30000);
    child.stderr.on('data', (chunk) => {
      text += chunk.toString();
      const found = text.match(/DevTools listening on (ws:\/\/\S+)/);
      if (found) {
        clearTimeout(timer);
        done(found[1]);
      }
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      fail(new Error(`chromium exited with ${code}: ${text.slice(-300)}`));
    });
  });

  return {
    endpoint,
    async close() {
      child.kill('SIGTERM');
      await new Promise((done) => setTimeout(done, 200));
      rmSync(profile, { recursive: true, force: true });
    },
  };
}

// A DevTools connection: commands go out, events come back.
class Devtools {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id !== undefined) {
        const entry = this.pending.get(message.id);
        if (!entry) return;
        this.pending.delete(message.id);
        if (message.error) entry.reject(new Error(`${message.error.message} (${entry.method})`));
        else entry.resolve(message.result);
        return;
      }
      const key = `${message.sessionId ?? ''}:${message.method}`;
      for (const listener of this.listeners.get(key) ?? []) listener(message.params ?? {});
    });
  }

  static async connect(endpoint) {
    const socket = new WebSocket(endpoint);
    await new Promise((done, fail) => {
      socket.addEventListener('open', done, { once: true });
      socket.addEventListener('error', () => fail(new Error('the DevTools socket would not open')), { once: true });
    });
    return new Devtools(socket);
  }

  send(method, params = {}, sessionId) {
    const id = this.nextId;
    this.nextId += 1;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((done, fail) => {
      this.pending.set(id, { resolve: done, reject: fail, method });
      this.socket.send(JSON.stringify(payload));
    });
  }

  on(method, listener, sessionId) {
    const key = `${sessionId ?? ''}:${method}`;
    const list = this.listeners.get(key) ?? [];
    list.push(listener);
    this.listeners.set(key, list);
  }

  close() {
    try {
      this.socket.close();
    } catch {
      // Closing twice is harmless.
    }
  }
}

// Read a value out of the page.
async function evaluate(devtools, sessionId, expression) {
  const result = await devtools.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  }, sessionId);
  if (result.exceptionDetails) {
    const details = result.exceptionDetails;
    throw new Error(details.exception?.description ?? details.text ?? 'the page threw');
  }
  return result.result?.value;
}

// Poll an expression until it is true.
async function waitUntil(devtools, sessionId, expression, timeout = 90000, step = 40) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await evaluate(devtools, sessionId, expression);
    if (value) return value;
    await new Promise((done) => setTimeout(done, step));
  }
  throw new Error(`timed out waiting for: ${expression}`);
}

// Open a page at a size, collecting every exception and console error.
async function openPage(devtools, url) {
  const { targetId } = await devtools.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await devtools.send('Target.attachToTarget', { targetId, flatten: true });

  const errors = [];
  devtools.on('Runtime.exceptionThrown', (params) => {
    const details = params.exceptionDetails ?? {};
    errors.push({
      kind: 'exception',
      text: details.exception?.description ?? details.text ?? 'unknown exception',
      line: details.lineNumber ?? null,
    });
  }, sessionId);
  devtools.on('Runtime.consoleAPICalled', (params) => {
    if (params.type !== 'error' && params.type !== 'assert') return;
    const text = (params.args ?? []).map((arg) => arg.value ?? arg.description ?? '').join(' ');
    errors.push({ kind: `console.${params.type}`, text });
  }, sessionId);
  devtools.on('Log.entryAdded', (params) => {
    const entry = params.entry ?? {};
    if (entry.level !== 'error') return;
    if (entry.url && entry.url.endsWith('/favicon.ico')) return;
    errors.push({ kind: 'log.error', text: entry.text, url: entry.url ?? null });
  }, sessionId);

  await devtools.send('Page.enable', {}, sessionId);
  await devtools.send('Runtime.enable', {}, sessionId);
  await devtools.send('Log.enable', {}, sessionId);
  await devtools.send('Emulation.setDeviceMetricsOverride', {
    width: WIDTH,
    height: HEIGHT,
    deviceScaleFactor: 1,
    mobile: false,
  }, sessionId);

  await devtools.send('Page.navigate', { url }, sessionId);
  return { sessionId, targetId, errors };
}

// The HUD panels, measured in the page: every panel that has to keep its
// own pixels, with the box it occupies and any place where two of them
// overlap. The record is the proof that the bottom band is clean.
const HUD_PROBE = `(() => {
  const panels = [
    ['lap', '.top-left .readout:first-of-type'],
    ['pos', '.top-left .readout:last-of-type'],
    ['minimap', '#minimap'],
    ['standings', '#standings'],
    ['speedo', '#speedo'],
    ['timing', '#gearline'],
    ['legend', '#hint'],
    ['circuit', '.hud-circuit'],
  ];
  const round = (value) => Math.round(value * 10) / 10;
  const boxes = [];
  for (const [name, selector] of panels) {
    const node = document.querySelector(selector);
    if (!node) continue;
    const rect = node.getBoundingClientRect();
    boxes.push({
      name,
      x: round(rect.x),
      y: round(rect.y),
      w: round(rect.width),
      h: round(rect.height),
      right: round(rect.right),
      bottom: round(rect.bottom),
    });
  }
  const overlaps = [];
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i];
      const b = boxes[j];
      const w = Math.min(a.right, b.right) - Math.max(a.x, b.x);
      const h = Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y);
      if (w > 0.5 && h > 0.5) {
        overlaps.push({ a: a.name, b: b.name, w: round(w), h: round(h) });
      }
    }
  }
  return { panels: boxes, overlaps };
})()`;

// ------------------------------------------------------------------- the run

function argument(name, fallback) {
  const index = process.argv.indexOf(name);
  return index === -1 ? fallback : process.argv[index + 1];
}

// The pixel size of a JPEG, read from its frame header.
function jpegSize(buffer) {
  let offset = 2;
  while (offset < buffer.length) {
    if (buffer[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buffer[offset + 1];
    const length = buffer.readUInt16BE(offset + 2);
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) return { width: buffer.readUInt16BE(offset + 7), height: buffer.readUInt16BE(offset + 5) };
    offset += 2 + length;
  }
  return { width: 0, height: 0 };
}

const outDir = resolve(REPO, argument('--out', 'screenshots'));
const recordPath = resolve(REPO, argument('--record', 'shots.json'));
const only = argument('--only', null);
mkdirSync(outDir, { recursive: true });

const wanted = only ? SCENES.filter((scene) => scene.scene === only || scene.file === only) : SCENES;
if (wanted.length === 0) {
  console.error(`no scene called ${only}`);
  process.exit(2);
}

const server = await serve(join(REPO, 'game'));
const browser = await launchBrowser();
const devtools = await Devtools.connect(browser.endpoint);
const records = [];

try {
  for (const shot of wanted) {
    const url = `${server.url}/index.html?shot=${shot.scene}&seed=${shot.seed}`;
    const page = await openPage(devtools, url);
    let ready = false;
    try {
      await waitUntil(devtools, page.sessionId, 'window.__shotReady === true');
      ready = true;
    } catch (error) {
      page.errors.push({ kind: 'ready', text: String(error.message ?? error) });
    }

    let state = null;
    let shotError = null;
    try {
      state = await evaluate(devtools, page.sessionId, 'window.__shotState ?? null');
      shotError = await evaluate(devtools, page.sessionId, 'window.__shotError ?? null');
    } catch (error) {
      page.errors.push({ kind: 'state', text: String(error.message ?? error) });
    }

    let hud = null;
    try {
      hud = await evaluate(devtools, page.sessionId, HUD_PROBE);
    } catch (error) {
      page.errors.push({ kind: 'hud', text: String(error.message ?? error) });
    }

    let bytes = 0;
    let width = 0;
    let height = 0;
    try {
      const picture = await devtools.send('Page.captureScreenshot', {
        format: 'jpeg',
        quality: QUALITY,
        captureBeyondViewport: false,
        clip: { x: 0, y: 0, width: WIDTH, height: HEIGHT, scale: 1 },
      }, page.sessionId);
      const buffer = Buffer.from(picture.data, 'base64');
      writeFileSync(join(outDir, shot.file), buffer);
      bytes = buffer.length;
      const size = jpegSize(buffer);
      width = size.width;
      height = size.height;
    } catch (error) {
      page.errors.push({ kind: 'capture', text: String(error.message ?? error) });
    }

    const record = {
      file: shot.file,
      scene: shot.scene,
      seed: shot.seed,
      ready,
      bytes,
      width,
      height,
      exceptionCount: page.errors.filter((error) => error.kind === 'exception').length,
      errorCount: page.errors.length,
      errors: page.errors,
      shotError,
      state,
      hud,
    };
    records.push(record);

    console.log(
      `${shot.file} scene=${shot.scene} seed=${shot.seed} ${ready ? 'ready' : 'NOT READY'}`
      + ` ${bytes} bytes ${width}x${height} errors=${page.errors.length}`
      + ` race=${state ? state.raceState : '?'} lap=${state ? state.lap : '?'}`
      + ` speed=${state ? state.speed : '?'}kph`,
    );
    for (const error of page.errors) console.log(`   ${error.kind}: ${error.text}`);
    if (shotError) console.log(`   shotError: ${String(shotError).split('\n')[0]}`);
    if (hud) {
      for (const panel of hud.panels) {
        console.log(
          `   hud ${panel.name.padEnd(9)} x=${panel.x} y=${panel.y}`
          + ` w=${panel.w} h=${panel.h} right=${panel.right} bottom=${panel.bottom}`,
        );
      }
      for (const overlap of hud.overlaps) {
        console.log(`   HUD OVERLAP ${overlap.a} x ${overlap.b}: ${overlap.w}x${overlap.h}`);
      }
    }
  }
} finally {
  devtools.close();
  await browser.close();
  await server.close();
}

writeFileSync(recordPath, `${JSON.stringify(records, null, 2)}\n`);
console.log(`record written to ${recordPath}`);
