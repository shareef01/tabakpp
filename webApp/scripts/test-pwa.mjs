// Production service-worker regression for #80. Uses real app/SW builds, not demo mocks.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'tabakpp-pwa-'));
const evidence = { builds: {}, scenarios: [], documents: [], scripts: [], workerErrors: [], consoleErrors: [], warnings: [], caches: {} };
const output = process.env.PWA_TEST_REPORT || path.join(temporary, 'results.json');
const deniedNavigationURLs = new Set();
evidence.expectedNetworkFailures = [];
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
let directory;
let online = true;
let documentResponses = 0;
let secureServer;
const serve = (request, response) => {
  // CDP offline alone can vary between page and SW targets. No server response
  // can succeed during offline scenarios, even if a worker bypasses emulation.
  if (!online) return request.socket.destroy();
  const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
  // Public routing probes exercise script/style destinations on reserved paths,
  // without authentication or simulated Firebase backend availability.
  if (/^\/(?:__|api)\//.test(pathname) && /\.(?:js|css)$/.test(pathname)) {
    response.setHeader('Content-Type', pathname.endsWith('.js') ? 'text/javascript' : 'text/css');
    response.setHeader('Cache-Control', 'no-store');
    return response.end('/* network-only reserved-path probe */');
  }
  let file = path.resolve(directory, `.${pathname}`);
  if (!file.startsWith(`${directory}${path.sep}`) && file !== directory) {
    response.writeHead(403); return response.end();
  }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(directory, 'index.html');
  response.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream');
  response.setHeader('Cache-Control', pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache, no-store, must-revalidate');
  if (path.extname(file) === '.html') documentResponses++;
  fs.createReadStream(file).pipe(response);
};
const server = http.createServer(serve);

function certificate() {
  const openssl = process.platform === 'win32' ? 'C:/Program Files/Git/usr/bin/openssl.exe' : 'openssl';
  const key = path.join(temporary, 'loopback.key'), cert = path.join(temporary, 'loopback.crt');
  const result = spawnSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=tabakpp.firebaseapp.com', '-keyout', key, '-out', cert], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.error?.message || result.stderr);
  return { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
}

function executable() {
  // Same precedence as scripts/check-a11y-axe.mjs and scripts/screenshot.mjs:
  // explicit env path, then Playwright's per-platform download layouts (Linux,
  // macOS, Windows), then system installs (CI runners ship /usr/bin/google-chrome).
  const explicit = process.env.PUPPETEER_EXECUTABLE_PATH || process.env.CHROME_BIN || process.env.CHROME_PATH;
  if (explicit) {
    assert(fs.existsSync(explicit), `Browser path does not exist: ${explicit}`);
    return explicit;
  }
  const layouts = {
    win32: ['chrome-win64/chrome.exe', 'chrome-win/chrome.exe'],
    darwin: ['chrome-mac/Chromium.app/Contents/MacOS/Chromium', 'chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium'],
    linux: ['chrome-linux/chrome', 'chrome-linux64/chrome'],
  }[process.platform] ?? ['chrome-linux/chrome'];
  const roots = [process.env.LOCALAPPDATA, process.env.APPDATA, process.env.HOME && path.join(process.env.HOME, '.cache')]
    .filter(Boolean)
    .map((base) => path.join(base, 'ms-playwright'));
  const candidates = [];
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    for (const folder of fs.readdirSync(root).sort().reverse()) {
      if (!folder.startsWith('chromium-')) continue;
      for (const layout of layouts) candidates.push(path.join(root, folder, layout));
    }
  }
  candidates.push(
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  );
  const found = candidates.find(candidate => candidate && fs.existsSync(candidate));
  assert(found, 'No Chromium found. Set PUPPETEER_EXECUTABLE_PATH, or run `npx playwright install --with-deps chromium` (CI does).');
  return found;
}

function build(label) {
  const destination = path.join(temporary, label);
  const result = spawnSync(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', destination, '--emptyOutDir'], {
    cwd: root, encoding: 'utf8', env: {
      ...process.env, VITE_BUILD_ID: label,
      // Non-secret client config exercises the real signed-out app. No Firebase
      // auth/data responses are mocked and no sign-in/data operation is attempted.
      VITE_FIREBASE_API_KEY: 'pwa-local-public-test-key', VITE_FIREBASE_AUTH_DOMAIN: 'demo-tabakpp-pwa.firebaseapp.com',
      VITE_FIREBASE_PROJECT_ID: 'demo-tabakpp-pwa', VITE_FIREBASE_STORAGE_BUCKET: 'demo-tabakpp-pwa.appspot.com',
      VITE_FIREBASE_MESSAGING_SENDER_ID: '123456789', VITE_FIREBASE_APP_ID: '1:123456789:web:abcdef123456',
    },
  });
  fs.writeFileSync(path.join(temporary, `${label}.log`), result.stdout + result.stderr);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const html = fs.readFileSync(path.join(destination, 'index.html'), 'utf8');
  const entry = html.match(/src="(\/assets\/index-[^"]+\.js)"/)[1];
  evidence.builds[label] = { directory: destination, entry };
  // First paint must not pull lazy-only code. Rolldown once grouped clsx (also
  // used by the app shell) into the recharts chunk, so index.html preloaded all
  // of recharts (~108 kB gzip) for the Track screen.
  const eager = [...html.matchAll(/\/assets\/([\w.-]+)\.js/g)].map(match => match[1]);
  for (const lazyOnly of ['recharts', 'heic2any', 'firebase-functions']) {
    assert(!eager.some(name => name.startsWith(`${lazyOnly}-`)), `${lazyOnly} must not load on first paint (eager: ${eager.join(', ')})`);
  }
  return destination;
}

async function caches(page, label) {
  const contents = await page.evaluate(async () => {
    const result = {};
    for (const name of await window.caches.keys()) result[name] = (await (await window.caches.open(name)).keys()).map(request => request.url);
    return result;
  });
  evidence.caches[label] = contents;
  assert(!Object.keys(contents).includes('tabak-pages'), 'no competing runtime HTML cache');
  const urls = Object.values(contents).flat();
  assert(urls.some(url => new URL(url).pathname.startsWith('/assets/')), 'static assets precached');
  const origin = new URL(page.url()).origin;
  assert(urls.every(value => {
    const url = new URL(value);
    return url.origin === origin && !/^\/(?:api|__)/.test(url.pathname) && !url.pathname.includes('heic2any') &&
      (url.pathname.startsWith('/assets/') || /^\/(?:offline-shell\.html|noise\.svg|favicon\.svg|icon-\d+\.png|apple-touch-icon\.png|splash-[\dx]+\.png)$/.test(url.pathname));
  }), 'only same-origin public static shell/assets; no reserved/API/user-data caching');
  return urls;
}

// Generous limit for the settle waits on slow CI runners.
const SETTLE_TIMEOUT = 90_000;
// Chrome fetches the favicon outside the page. When the service worker answers
// it, Puppeteer can miss its "finished" event, so it looks in flight forever
// and page.waitForNetworkIdle never resolves (CI evidence: the only pending
// request at a 90 s timeout was `other …/favicon.svg`). settle() ignores it.
const IGNORED_IN_FLIGHT = /^other \S+\/favicon\.(?:svg|ico)(?:\?\S*)?$/;
// Requests still in flight per page, recorded on failure so a timeout says
// what kept the network busy.
const inFlight = new Map();

// Like page.waitForNetworkIdle({ idleTime: 500 }), but over this page's own
// in-flight tracking, so a stuck favicon fetch can't block it forever.
async function settle(page, idleTime = 500) {
  const pending = inFlight.get(page);
  const busy = () => [...pending.values()].filter(entry => !IGNORED_IN_FLIGHT.test(entry));
  const deadline = Date.now() + SETTLE_TIMEOUT;
  let idleSince = null;
  while (Date.now() < deadline) {
    if (busy().length) idleSince = null;
    else if (idleSince === null) idleSince = Date.now();
    else if (Date.now() - idleSince >= idleTime) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error(`settle timed out after ${SETTLE_TIMEOUT} ms; in flight: ${busy().join(', ')}`);
}

async function pageFor(context) {
  const page = await context.newPage();
  const pending = new Map();
  inFlight.set(page, pending);
  page.on('request', request => pending.set(request, `${request.resourceType()} ${request.url()}`));
  page.on('requestfinished', request => pending.delete(request));
  page.on('requestfailed', request => pending.delete(request));
  page.on('pageerror', error => evidence.consoleErrors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') evidence.consoleErrors.push(message.text());
    if (message.type() === 'warn') evidence.warnings.push(message.text());
  });
  const session = await page.createCDPSession();
  await session.send('Network.enable', { maxTotalBufferSize: 4 * 1024 * 1024, maxResourceBufferSize: 1024 * 1024, enableDurableMessages: true });
  session.on('Network.responseReceived', event => {
    if (event.type === 'Document') evidence.documents.push({ requestId: event.requestId, url: event.response.url, worker: event.response.fromServiceWorker, status: event.response.status });
    if (event.type === 'Script') evidence.scripts.push({ url: event.response.url, worker: event.response.fromServiceWorker });
  });
  await session.send('ServiceWorker.enable');
  session.on('ServiceWorker.workerVersionUpdated', event => {
    evidence.workerVersions = event.versions;
  });
  session.on('ServiceWorker.workerErrorReported', event => {
    const error = event.errorMessage;
    // Explicit NetworkOnly denial rejects respondWith while offline. Only the
    // exact no-response errors for deliberately tested denied URLs are expected.
    const expected = [...deniedNavigationURLs].some(url => error.errorMessage ===
      `Uncaught (in promise) no-response: no-response :: ${JSON.stringify([{ url, error: {} }])}`);
    (expected ? evidence.expectedNetworkFailures : evidence.workerErrors).push(error);
  });
  return { page, session };
}

async function shell(page, base, route, label, offline = false) {
  const before = documentResponses;
  const firstDocument = evidence.documents.length;
  // Puppeteer's intercepted offline goto can return null for a SW response.
  // CDP must independently report a real document response; existing DOM is insufficient.
  await page.goto(base + route, { waitUntil: 'domcontentloaded', timeout: 30000 });
  const response = evidence.documents.slice(firstDocument).find(document => document.url === base + route);
  assert(response, 'actual HTML navigation response required');
  await page.waitForSelector('input[type="email"]');
  await page.waitForFunction(expected => localStorage.getItem('tabak_build_id') === expected, {}, label);
  // Read the build marker from the settled DOM rather than from
  // Network.getResponseBody. The build-id effect can issue a one-shot reload
  // right after navigation; Chrome may then evict the previous document's
  // response body, making a later getResponseBody call fail with "No resource
  // with given identifier found". The parsed DOM still carries the HTML that
  // was actually served, including the hashed entry script.
  const servedHtml = await page.evaluate(() => document.documentElement.outerHTML);
  assert(servedHtml.includes(evidence.builds[label].entry), `${route} serves ${label} HTML`);
  if (offline) {
    assert(response.worker, `${route} must be served by the controlling SW`);
    assert.equal(documentResponses, before, 'offline navigation cannot receive an HTTP document');
  }
  evidence.scenarios.push({ route, label, offline, serviceWorker: response.worker, status: response.status });
}

async function run() {
  const hosting = JSON.parse(fs.readFileSync(path.resolve(root, '../firebase.json'), 'utf8')).hosting;
  assert(hosting.rewrites.some(rule => rule.source === '**' && rule.destination === '/index.html'), 'test server matches actual SPA rewrites');
  directory = build('pwa-regression-A');
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  secureServer = https.createServer(certificate(), serve);
  await new Promise(resolve => secureServer.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await puppeteer.launch({
    executablePath: executable(),
    headless: true,
    timeout: 60000,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--no-proxy-server',
      '--ignore-certificate-errors',
      '--host-resolver-rules=MAP tabakpp.web.app 127.0.0.1, MAP tabakpp.firebaseapp.com 127.0.0.1',
    ],
  });
  evidence.browser = await browser.version();
  try {
    const context = await browser.createBrowserContext(); // Fresh SW/cache/IDB/local state.
    const { page } = await pageFor(context);
    await shell(page, base, '/', 'pwa-regression-A');
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    await caches(page, 'installed-A');
    online = false;
    await page.setOfflineMode(true);
    // History/settings were never visited online; these are real app paths.
    for (const route of ['/', '/index.html', '/history', '/settings']) await shell(page, base, route, 'pwa-regression-A', true);
    for (const route of ['/api/probe', '/__/auth/handler']) {
      deniedNavigationURLs.add(base + route);
      await assert.rejects(page.goto(base + route, { waitUntil: 'domcontentloaded', timeout: 10000 }), /ERR_INTERNET_DISCONNECTED|ERR_FAILED|ERR_EMPTY_RESPONSE/);
      evidence.scenarios.push({ route, excludedFromShell: true });
    }
    const offlineCount = documentResponses;
    online = true;
    await page.setOfflineMode(false);
    directory = build('pwa-regression-B');
    assert.notEqual(evidence.builds['pwa-regression-A'].entry, evidence.builds['pwa-regression-B'].entry);
    let navigations = 0;
    page.on('framenavigated', frame => { if (frame === page.mainFrame()) navigations++; });
    // The A worker must prefer online B HTML even before we request a SW update.
    await shell(page, base, '/history?deployment=B', 'pwa-regression-B');
    assert(documentResponses > offlineCount, 'online deployment really reaches server');
    // The build-id effect sets localStorage immediately before its one-shot
    // reload. Let that navigation finish before asking the browser to update.
    await settle(page);
    await page.waitForSelector('input[type="email"]');
    // Use the real browser update API, then a normal online refresh. Chrome's
    // DevTools updateRegistration can stop a worker mid-activation; it is not
    // the app's update path. Never force skipWaiting/activation from the test.
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update()).catch(error => {
      // autoUpdate may reload the calling document as the new worker claims it.
      if (!error.message.includes('Execution context was destroyed')) throw error;
    });
    await settle(page);
    await page.waitForSelector('input[type="email"]');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(async entry => {
      const registration = await navigator.serviceWorker.getRegistration();
      if (registration.active?.state !== 'activated' || registration.waiting) return false;
      for (const name of await window.caches.keys()) if (name.includes('precache')) {
        if (await (await window.caches.open(name)).match(entry)) return true;
      }
      return false;
    }, { timeout: SETTLE_TIMEOUT, polling: 100 }, evidence.builds['pwa-regression-B'].entry);
    await settle(page);
    await page.waitForSelector('input[type="email"]');
    assert(navigations <= 4, `no SW/build-identity reload loop (${navigations})`);
    const urls = await caches(page, 'activated-B');
    assert(!urls.some(url => new URL(url).pathname === evidence.builds['pwa-regression-A'].entry), 'old precache entry removed');
    assert.equal(urls.filter(url => new URL(url).pathname === '/offline-shell.html').length, 1, 'one revisioned shell snapshot, no duplicate page cache');
    online = false;
    await page.setOfflineMode(true);
    await shell(page, base, '/settings', 'pwa-regression-B', true);
    await context.close();
    online = true;
    const mobileContext = await browser.createBrowserContext();
    const { page: mobile } = await pageFor(mobileContext);
    await mobile.setViewport({ width: 390, height: 844 });
    await shell(mobile, base, '/', 'pwa-regression-B');
    await mobile.evaluate(() => navigator.serviceWorker.ready);
    await mobile.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    online = false;
    await mobile.setOfflineMode(true);
    await shell(mobile, base, '/settings', 'pwa-regression-B', true);
    await caches(mobile, 'mobile-B');
    // Wait for the real sign-in entrance animation before visual evidence.
    await mobile.waitForFunction(() => {
      let element = document.querySelector('input[type="email"]');
      if (!element) return false;
      for (; element; element = element.parentElement) {
        if (Number(getComputedStyle(element).opacity) < 0.99) return false;
      }
      return true;
    });
    await mobile.screenshot({ path: path.join(temporary, 'mobile-offline.png') });
    await mobileContext.close();
    for (const host of ['tabakpp.firebaseapp.com', 'tabakpp.web.app']) {
      online = true;
      const hostingContext = await browser.createBrowserContext();
      const { page: hosting } = await pageFor(hostingContext);
      const hostingBase = `https://${host}:${secureServer.address().port}`;
      await shell(hosting, hostingBase, '/', 'pwa-regression-B');
      await hosting.evaluate(() => navigator.serviceWorker.ready);
      await hosting.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
      assert.equal(await hosting.evaluate(() => location.hostname), host);
      assert(await hosting.evaluate(() => isSecureContext), 'real secure SW origin');
      await hosting.evaluate(async () => {
        for (const prefix of ['/__', '/api']) for (const extension of ['js', 'css']) {
          await new Promise((resolve, reject) => {
            const element = document.createElement(extension === 'js' ? 'script' : 'link');
            if (extension === 'js') element.src = `${prefix}/routing-probe.js`;
            else { element.rel = 'stylesheet'; element.href = `${prefix}/routing-probe.css`; }
            element.onload = resolve; element.onerror = reject; document.head.append(element);
          });
        }
      });
      // Cross-origin scripts (e.g. apis.google.com for Google sign-in) must
      // bypass the worker: a worker-made fetch is bound by sw.js's CSP
      // connect-src, which does not list script hosts.
      const crossOrigin = `https://${host === 'tabakpp.web.app' ? 'tabakpp.firebaseapp.com' : 'tabakpp.web.app'}:${secureServer.address().port}/__/cross-origin-probe.js`;
      await hosting.evaluate(src => new Promise((resolve, reject) => {
        const element = document.createElement('script');
        element.src = src; element.onload = resolve; element.onerror = reject; document.head.append(element);
      }), crossOrigin);
      await settle(hosting);
      const probe = evidence.scripts.find(script => script.url === crossOrigin);
      assert(probe, 'cross-origin probe script response observed');
      assert.equal(probe.worker, false, 'cross-origin script is fetched by the browser, not the SW');
      await caches(hosting, `${host}-reserved-resources`);
      evidence.scenarios.push({ host, reservedScriptsAndStylesUncached: true, crossOriginBypassesWorker: true });
      online = false;
      await hosting.setOfflineMode(true);
      for (const route of ['/', '/index.html', '/history', '/settings']) await shell(hosting, hostingBase, route, 'pwa-regression-B', true);
      for (const route of ['/__/auth/handler', '/api/probe']) {
        deniedNavigationURLs.add(hostingBase + route);
        await assert.rejects(hosting.goto(hostingBase + route, { waitUntil: 'domcontentloaded', timeout: 10000 }), /ERR_INTERNET_DISCONNECTED|ERR_FAILED|ERR_EMPTY_RESPONSE/);
        evidence.scenarios.push({ host, route, excludedFromShell: true });
      }
      await hostingContext.close();
    }
    assert.deepEqual(evidence.workerErrors, [], 'no SW initialization/runtime errors');
    assert.deepEqual(evidence.consoleErrors, [], 'no fatal browser errors');
    assert.deepEqual(evidence.warnings, []);
    console.log(`PWA regression passed: ${evidence.scenarios.length} scenarios; ${evidence.browser}`);
  } catch (error) {
    evidence.failureState = await Promise.all((await browser.pages()).map(page => page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      const cacheContents = {};
      for (const name of await caches.keys()) cacheContents[name] = (await (await caches.open(name)).keys()).map(request => request.url);
      return {
        url: location.href, build: localStorage.getItem('tabak_build_id'),
        controller: navigator.serviceWorker.controller?.scriptURL,
        active: registration?.active?.state, installing: registration?.installing?.state,
        waiting: registration?.waiting?.state, cacheContents,
      };
    }).catch(failure => ({ diagnosticError: failure.message }))));
    evidence.inFlightRequests = [...inFlight.values()].map(pending => [...pending.values()]);
    throw error;
  } finally { await browser.close(); }
}

try { await run(); } catch (error) {
  evidence.failure = error.stack;
  console.error(error);
  // Log full fixture-only evidence on CI failure, including worker lifecycle.
  console.error(JSON.stringify(evidence, null, 2));
  process.exitCode = 1;
}
finally {
  server.closeAllConnections(); server.close();
  secureServer?.closeAllConnections(); secureServer?.close();
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, JSON.stringify(evidence, null, 2));
  console.log(`PWA evidence: ${output}`);
  // Keep failed evidence; successful CI runs need only their explicit report.
  if (!process.exitCode && !process.env.PWA_TEST_KEEP_OUTPUT) {
    const resolved = path.resolve(temporary);
    assert.equal(path.dirname(resolved), path.resolve(os.tmpdir()));
    assert(path.basename(resolved).startsWith('tabakpp-pwa-'));
    fs.rmSync(resolved, { recursive: true, force: true });
  }
}
