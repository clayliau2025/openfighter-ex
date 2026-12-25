import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, runtimeUrlToFile } from './lib/packs.mjs';

/** Finds a Chromium-family browser that is already installed; nothing is downloaded. */
export function findChrome() {
  const home = os.homedir();
  const fixed = [
    process.env.FORGE_CHROME,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean);
  for (const cache of [path.join(home, 'Library/Caches/ms-playwright'), path.join(home, '.cache/ms-playwright')]) {
    if (!fs.existsSync(cache)) continue;
    for (const dir of fs.readdirSync(cache).filter((d) => d.startsWith('chromium_headless_shell'))) {
      for (const sub of fs.readdirSync(path.join(cache, dir))) fixed.push(path.join(cache, dir, sub, 'chrome-headless-shell'));
    }
  }
  return fixed.find((p) => fs.existsSync(p)) ?? null;
}

export function hasFfmpeg() {
  return spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;
}

async function launchChrome(bin, profileDir) {
  const child = spawn(bin, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profileDir}`, '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--disable-sync', '--mute-audio', '--hide-scrollbars', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  const endpoint = await new Promise((resolve, reject) => {
    let text = '';
    const timer = setTimeout(() => reject(new Error('瀏覽器啟動逾時')), 30000);
    child.on('error', reject);
    child.on('exit', (code) => reject(new Error(`瀏覽器提前結束（${code}）`)));
    child.stderr.on('data', (d) => {
      text += d;
      const m = text.match(/DevTools listening on (ws:\S+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
  });
  return { child, endpoint };
}

/** Minimal DevTools client on Node's built-in WebSocket, so no extra package is needed. */
async function connectPage(endpoint, url) {
  const origin = new URL(endpoint).host;
  const target = await (await fetch(`http://${origin}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' })).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error('無法連線到瀏覽器'));
  });
  let seq = 0;
  const waiting = new Map();
  const problems = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails;
      problems.push(d.exception?.description ?? d.text);
    }
    const job = waiting.get(msg.id);
    if (!job) return;
    waiting.delete(msg.id);
    if (msg.error) job.reject(new Error(msg.error.message));
    else job.resolve(msg.result);
  };
  ws.onclose = () => {
    for (const job of waiting.values()) job.reject(new Error('瀏覽器連線中斷'));
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    waiting.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  await send('Runtime.enable');
  const evaluate = async (expression) => {
    const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text);
    return res.result.value;
  };
  return { evaluate, problems, close: () => ws.close() };
}

function startEncoder(outFile, hz, seconds, bgm) {
  const args = ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(hz), '-i', '-'];
  if (bgm) args.push('-stream_loop', '-1', '-i', bgm, '-af', `volume=0.8,afade=t=out:st=${Math.max(0, seconds - 1.5)}:d=1.5`, '-c:a', 'aac', '-b:a', '160k');
  args.push('-t', String(seconds), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', outFile);
  const child = spawn('ffmpeg', args, { stdio: ['pipe', 'ignore', 'pipe'] });
  let err = '';
  child.stderr.on('data', (d) => (err += d));
  child.stdin.on('error', () => {}); // the exit code below carries the real reason
  const done = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg 失敗：${err.trim()}`))));
  });
  done.catch(() => {});
  return {
    write: (buf) => new Promise((resolve) => (child.stdin.write(buf) ? resolve() : child.stdin.once('drain', resolve))),
    finish: () => {
      child.stdin.end();
      return done;
    },
    kill: () => child.kill(),
  };
}

export async function captureTrailer({ outDir, p1, p2, p1Assist, p2Assist, stage, seconds, title, tagline, bgmUrl }) {
  const chrome = findChrome();
  const { createServer } = await import('vite');
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ofex-capture-'));
  const srv = await createServer({
    root: ROOT, logLevel: 'error', cacheDir: path.join(profileDir, 'vite'),
    server: { host: '127.0.0.1', port: 5199, strictPort: false, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  let browser = null;
  let page = null;
  const encoders = [];
  try {
    await srv.listen();
    const { port } = srv.httpServer.address();
    browser = await launchChrome(chrome, profileDir);
    page = await connectPage(browser.endpoint, `http://127.0.0.1:${port}/scripts/forge/capture/index.html`);
    for (let i = 0; !(await page.evaluate('window.captureReady === true')); i++) {
      if (page.problems.length) throw new Error(page.problems[0]);
      if (i > 300) throw new Error('錄影頁面載入逾時');
      await new Promise((r) => setTimeout(r, 100));
    }
    const info = await page.evaluate(`window.captureStart(${JSON.stringify({ p1, p2, p1Assist, p2Assist, stage, seconds, title, tagline })})`);
    const bgmFile = bgmUrl ? runtimeUrlToFile(bgmUrl) : null;
    const bgm = bgmFile && fs.existsSync(bgmFile) ? bgmFile : null;
    const files = ['trailer_16x9.mp4', 'trailer_9x16.mp4'].map((f) => path.join(outDir, f));
    for (const f of files) encoders.push(startEncoder(f, info.hz, seconds, bgm));
    for (let done = 0; done < info.total; ) {
      const frames = await page.evaluate('window.captureFrames(12)');
      if (!frames.length) break;
      for (const pair of frames) await Promise.all(pair.map((b64, i) => encoders[i].write(Buffer.from(b64, 'base64'))));
      done += frames.length;
    }
    await Promise.all(encoders.map((e) => e.finish()));
    if (page.problems.length) throw new Error(page.problems[0]);
    return { files, seed: info.seed, hasMusic: Boolean(bgm) };
  } catch (err) {
    for (const e of encoders) e.kill();
    throw err;
  } finally {
    page?.close();
    if (browser) {
      const gone = new Promise((r) => browser.child.once('close', r));
      browser.child.kill();
      await Promise.race([gone, new Promise((r) => setTimeout(r, 3000))]);
    }
    await srv.close();
    fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
