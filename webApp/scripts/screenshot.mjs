// Captures PWA screenshots from the demo build (dist-demo/) for the README.
// Works cross-platform on Linux, macOS, and Windows.
//
//   npm run build:demo && node scripts/screenshot.mjs
//
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import fs from 'node:fs';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(dir, '../dist-demo');
const outDir = path.resolve(dir, '../../assets/screenshots');
const desktopDir = path.join(outDir, 'web', 'desktop', 'red');
const mobileDir = path.join(outDir, 'web', 'mobile', 'red');
const showcaseDir = path.join(outDir, 'showcase');

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2', '.woff': 'font/woff',
};

/** Canonical Signal Red (ACCENTS[0] in src/constants/ui.js). */
const RED = '#FF5F5F';
const DESKTOP_VIEW = { width: 1440, height: 900, deviceScaleFactor: 2 };
const MOBILE_VIEW = { width: 390, height: 844, deviceScaleFactor: 3 };

const SHOTS = [
  { name: 'auth', hash: '#auth' },
  { name: 'track', hash: '' },
  { name: 'history', hash: '', nav: 'History' },
  { name: 'settings', hash: '', nav: 'Settings' },
];

function findChrome() {
  const explicit = process.env.PUPPETEER_EXECUTABLE_PATH || process.env.CHROME_BIN || process.env.CHROME_PATH;
  if (explicit) {
    if (!fs.existsSync(explicit)) throw new Error(`Browser path does not exist: ${explicit}`);
    return explicit;
  }

  const layouts = {
    win32: ['chrome-win64/chrome.exe', 'chrome-win/chrome.exe'],
    darwin: ['chrome-mac/Chromium.app/Contents/MacOS/Chromium', 'chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium'],
    linux: ['chrome-linux/chrome', 'chrome-linux64/chrome'],
  }[process.platform] ?? ['chrome-linux/chrome'];

  const roots = [process.env.LOCALAPPDATA, process.env.APPDATA, process.env.HOME && path.join(process.env.HOME, '.cache')]
    .filter(Boolean)
    .map((r) => path.join(r, 'ms-playwright'));

  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    for (const entry of fs.readdirSync(root).sort().reverse()) {
      if (!entry.startsWith('chromium-')) continue;
      for (const layout of layouts) {
        const exe = path.join(root, entry, layout);
        if (fs.existsSync(exe)) return exe;
      }
    }
  }

  for (const candidate of [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ]) {
    if (fs.existsSync(candidate)) return candidate;
  }

  throw new Error('No Chromium found. Set CHROME_PATH or install Playwright Chromium.');
}

function startServer() {
  const server = http.createServer((req, res) => {
    let rel = decodeURIComponent(req.url.split('?')[0]);
    if (rel === '/') rel = '/index.html';
    let file = path.join(distDir, path.normalize(rel));
    if (!file.startsWith(distDir) || !fs.existsSync(file)) file = path.join(distDir, 'index.html');
    res.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const copySafe = (src, dest) => {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, fs.readFileSync(src));
};

async function run() {
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    throw new Error('Missing dist-demo/index.html — run "npm run build:demo" first.');
  }
  fs.mkdirSync(desktopDir, { recursive: true });
  fs.mkdirSync(mobileDir, { recursive: true });
  fs.mkdirSync(showcaseDir, { recursive: true });

  const server = await startServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await puppeteer.launch({
    executablePath: findChrome(),
    headless: 'new',
    args: ['--no-sandbox', '--force-color-profile=srgb', '--hide-scrollbars'],
  });
  try {
    const page = await browser.newPage();
    const runtimeErrors = [];
    page.on('pageerror', (e) => runtimeErrors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') runtimeErrors.push(m.text()); });

    const accentQ = `?accent=${encodeURIComponent(RED)}`;

    const captureSet = async (view, label, destDir, copyShowcase = false) => {
      console.log(`\n${label} red (${RED}) @ ${view.width}x${view.height}`);
      for (const shot of SHOTS) {
        await page.setViewport(view);
        const url = shot.hash ? `${base}/${accentQ}${shot.hash}` : `${base}/${accentQ}`;
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await wait(1200);
        if (shot.nav) {
          const selector = `button[aria-label="${shot.nav}"]`;
          await page.waitForSelector(selector, { timeout: 8000 });
          await page.$eval(selector, (el) => el.click());
          await wait(1200);
        }
        await page.evaluate(() => window.scrollTo(0, 0));
        await wait(400);
        if (runtimeErrors.length) {
          throw new Error(`${label}/${shot.name} runtime errors: ${runtimeErrors.join('\n')}`);
        }
        const file = `${shot.name}.png`;
        const dest = path.join(destDir, file);
        await page.screenshot({ path: dest, fullPage: false });
        if (copyShowcase) {
          copySafe(dest, path.join(showcaseDir, `web-${shot.name}.png`));
        }
        console.log(`  captured ${file}`);
      }
    };

    await captureSet(DESKTOP_VIEW, 'desktop', desktopDir, true);
    await captureSet(MOBILE_VIEW, 'mobile', mobileDir, false);
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((e) => { console.error(e); process.exit(1); });
