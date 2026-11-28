// Diorama live E2E on the throwaway kb-e2e-diorama stack (http://localhost:8099, made-up data).
// From the harness (kanboard-plugins/):
//   docker compose -f Diorama/Test/e2e/docker-compose.yml up -d
//   PLAYWRIGHT=$PWD/node_modules/playwright node Diorama/Test/e2e/diorama-e2e.mjs
//   docker compose -f Diorama/Test/e2e/docker-compose.yml down -v
// Evidence goes to $DIORAMA_E2E_OUT (default: reports/diorama-p1 in the harness).
import { spawnSync, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFakeAi, CHAT_APPEND } from './fake-ai.mjs';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright');
const HERE = dirname(fileURLToPath(import.meta.url));
const BASE = 'http://localhost:8099';
const CONTAINER = 'kb-e2e-diorama';
const GATEWAY = '172.17.0.1';
const AI_PORT = 11998;
const OUT = process.env.DIORAMA_E2E_OUT || resolve(HERE, '../../../reports/diorama-p1');
const EV = join(OUT, 'evidence');
mkdirSync(EV, { recursive: true });

const results = [];
const consoleErrors = [];
function record(step, ok, evidence) {
  results.push({ step, ok, evidence });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${step} :: ${typeof evidence === 'string' ? evidence : JSON.stringify(evidence)}`);
}
async function step(name, page, fn) {
  try { await fn(); } catch (e) {
    const shot = join(EV, `fail-${name.replace(/[^a-z0-9]+/gi, '-')}.png`);
    try { await page.screenshot({ path: shot }); } catch {}
    record(name, false, `${e.message.split('\n')[0]} (shot ${shot})`);
  }
}
const check = (cond, msg) => { if (!cond) throw new Error(msg); };

// ── Seed (made-up data) ─────────────────────────────────────────────────────
const PHP = `$in = json_decode(stream_get_contents(STDIN), true);
$p = new PDO('sqlite:/var/www/app/data/db.sqlite');
$p->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
$s = $p->prepare($in['sql']); $s->execute($in['params']);
echo json_encode($s->columnCount() ? $s->fetchAll(PDO::FETCH_ASSOC) : []);`;
function sql(query, params = []) {
  const r = spawnSync('docker', ['exec', '-i', CONTAINER, 'php', '-r', PHP], { input: JSON.stringify({ sql: query, params }), encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`sql failed: ${r.stderr || r.stdout}`);
  return JSON.parse(r.stdout || '[]');
}
const appToken = sql("SELECT value FROM settings WHERE option = 'api_token'")[0].value;
if (sql("SELECT 1 FROM settings WHERE option = 'application_url'").length) sql("UPDATE settings SET value = ? WHERE option = 'application_url'", [`${BASE}/`]);
else sql("INSERT INTO settings (option, value) VALUES ('application_url', ?)", [`${BASE}/`]);
let rpcId = 1;
async function rpc(method, params = {}) {
  const res = await fetch(`${BASE}/jsonrpc.php`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + Buffer.from(`jsonrpc:${appToken}`).toString('base64') },
    body: JSON.stringify({ jsonrpc: '2.0', method, id: rpcId++, params }),
  });
  const json = await res.json();
  if (json.error) throw new Error(`${method}: ${JSON.stringify(json.error)}`);
  return json.result;
}
const PROJECT = await rpc('createProject', { name: 'Diorama Demo', owner_id: 1 });
const TASK = await rpc('createTask', { project_id: PROJECT, title: 'Lighthouse concept art' });
const sceneRow = (id) => sql('SELECT code, params, locks, task_id FROM diorama_scenes WHERE id = ?', [id])[0];

const fakeAi = await startFakeAi(GATEWAY, AI_PORT);
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

async function context(viewport = { width: 1280, height: 800 }, colorScheme = 'light', storageState) {
  const ctx = await browser.newContext({ viewport, colorScheme, storageState });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push({ url: page.url(), text: m.text(), src: m.location()?.url || '' }); });
  page.on('pageerror', (e) => consoleErrors.push({ url: page.url(), text: 'pageerror: ' + e.message, src: '' }));
  if (!storageState) {
    await page.goto(`${BASE}/login`);
    await page.fill('input[name=username]', 'admin');
    await page.fill('input[name=password]', 'admin');
    await Promise.all([page.waitForNavigation(), page.click('button[type=submit]')]);
  }
  return { ctx, page };
}
const q = (params) => `${BASE}/?` + new URLSearchParams(params);
const studioReady = (page) => page.waitForSelector('#run:not([disabled])', { timeout: 30000 });
const sceneIdOf = (page) => Number(new URL(page.url()).searchParams.get('scene_id') || page.url().match(/scene\/(\d+)/)?.[1]);
async function waitFor(fn, ms = 15000, label = 'condition') {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out: ${label}`); await new Promise((r) => setTimeout(r, 250)); }
}

// Image statistics run in a blank page: decode a PNG and measure Laplacian variance of a strip.
let lab;
async function stats(png, strips) {
  return lab.evaluate(async ({ b64, strips }) => {
    const blob = await (await fetch('data:image/png;base64,' + b64)).blob();
    const bmp = await createImageBitmap(blob);
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const g = c.getContext('2d');
    g.drawImage(bmp, 0, 0);
    const { data, width, height } = g.getImageData(0, 0, bmp.width, bmp.height);
    const lum = (x, y) => { const i = (y * width + x) * 4; return 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]; };
    const out = { width, height };
    for (const [name, [a, b]] of Object.entries(strips)) {
      const y0 = Math.max(1, Math.round(a * height)); const y1 = Math.min(height - 2, Math.round(b * height));
      let n = 0, sum = 0, sq = 0;
      for (let y = y0; y <= y1; y++) for (let x = 1; x < width - 1; x++) {
        const l = 4 * lum(x, y) - lum(x - 1, y) - lum(x + 1, y) - lum(x, y - 1) - lum(x, y + 1);
        n++; sum += l; sq += l * l;
      }
      out[name] = sq / n - (sum / n) ** 2;
    }
    let s = 0, s2 = 0; const N = width * height;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const l = lum(x, y); s += l; s2 += l * l; }
    out.lumVariance = s2 / N - (s / N) ** 2;
    return out;
  }, { b64: png.toString('base64'), strips });
}

const admin = await context();
const ap = admin.page;
lab = await admin.ctx.newPage();

// ── AiConnector: allow the gateway and add a profile pointing at the stub ───
await step('aiconnector profile', ap, async () => {
  await ap.goto(q({ controller: 'AiConnectorSettingsController', action: 'show', plugin: 'AiConnector' }));
  const net = ap.locator('form:has(textarea[name=allowed_hosts])');
  await net.locator('textarea[name=allowed_hosts]').fill(GATEWAY);
  await net.locator('input[name=allow_private]').check();
  await Promise.all([ap.waitForNavigation(), net.locator('button[type=submit]').click()]);
  await ap.goto(q({ controller: 'AiConnectorSettingsController', action: 'show', plugin: 'AiConnector' }));
  const form = ap.locator('form:has(input[name=label])');
  await form.locator('input[name=label]').fill('Stub Ollama');
  await form.locator('select[name=provider]').selectOption('ollama');
  await form.locator('input[name=model]').fill('demo-model');
  await form.locator('input[name=base_url]').fill(`http://${GATEWAY}:${AI_PORT}/v1`);
  await Promise.all([ap.waitForNavigation(), form.locator('button[type=submit]').click()]);
  check((await ap.content()).includes('Stub Ollama'), 'profile not listed');
  record('aiconnector profile', true, `Stub Ollama → http://${GATEWAY}:${AI_PORT}/v1`);
});

// ── 1. Create a scene from the gallery ──────────────────────────────────────
let galleryScene;
await step('gallery create', ap, async () => {
  await ap.goto(q({ controller: 'SceneController', action: 'gallery', plugin: 'Diorama', project_id: PROJECT }));
  await Promise.all([ap.waitForNavigation(), ap.click('button[name=preset][value=island-beach]')]);
  await studioReady(ap);
  galleryScene = sceneIdOf(ap);
  check(galleryScene > 0, `no scene id in ${ap.url()}`);
  check((await ap.inputValue('#code')).length > 100, 'preset code missing');
  await ap.waitForSelector('#diorama-frame[data-runtime="ready"]');
  record('gallery create', true, { scene: galleryScene, url: ap.url() });
});

// ── 2. A scene for the task (the export target) ─────────────────────────────
let scene;
await step('task scene', ap, async () => {
  await ap.goto(q({ controller: 'TaskViewController', action: 'show', task_id: TASK, project_id: PROJECT }));
  await Promise.all([ap.waitForNavigation(), ap.click('text=New scene for this task')]);
  await studioReady(ap);
  scene = sceneIdOf(ap);
  check(Number(sceneRow(scene).task_id) === TASK, 'scene not linked to the task');
  record('task scene', true, { scene, task: TASK });
});

// ── 3. Roll everything with Terrain locked ──────────────────────────────────
const TERRAIN = ['land', 'world seed', 'roughness', 'sea level'];
await step('roll with terrain locked', ap, async () => {
  await ap.click('[data-lock=terrain]');
  await waitFor(() => JSON.parse(sceneRow(scene).locks || '[]').includes('terrain'), 10000, 'locks saved');
  const before = JSON.parse(sceneRow(scene).params || '{}');
  await ap.click('[data-roll="*"]');
  const after = await waitFor(() => { const p = JSON.parse(sceneRow(scene).params || '{}'); return JSON.stringify(p) !== JSON.stringify(before) && p; }, 15000, 'rolled params saved');
  const changedTerrain = TERRAIN.filter((k) => before[k] !== after[k]);
  check(changedTerrain.length === 0, `terrain params changed: ${changedTerrain}`);
  const rolled = Object.keys(after).filter((k) => !TERRAIN.includes(k));
  check(rolled.length > 0, 'nothing outside terrain rolled');
  await studioReady(ap);
  record('roll with terrain locked', true, { terrainBefore: Object.fromEntries(TERRAIN.map((k) => [k, before[k]])), terrainAfter: Object.fromEntries(TERRAIN.map((k) => [k, after[k]])), rolled });
});

// ── 4. Populate Rocks ───────────────────────────────────────────────────────
await step('populate rocks', ap, async () => {
  const count = (s) => (s.match(/rock\(/g) || []).length;
  const before = count(await ap.inputValue('#code'));
  await ap.click('#populate button:has-text("Rocks")');
  const after = await waitFor(async () => { const n = count(await ap.inputValue('#code')); return n > before && n; }, 5000, 'rock added');
  await studioReady(ap);
  record('populate rocks', true, { rockCallsBefore: before, rockCallsAfter: after });
});

// ── 5. Edit to an error: gutter mark, last good scene kept ──────────────────
await step('error keeps last good scene', ap, async () => {
  const good = await ap.inputValue('#code');
  const viewport = ap.locator('#diorama-frame');
  const goodShot = await viewport.screenshot();
  const line = good.split('\n').length + 1;
  await ap.fill('#code', good + '\nnotAFunction()\n');
  const mark = await ap.waitForSelector('#gutter mark.gutter-error', { timeout: 10000 });
  const marked = Number(await mark.textContent());
  check(marked === line, `gutter marks line ${marked}, expected ${line}`);
  const overlay = await ap.textContent('#overlay');
  const errShot = await viewport.screenshot();
  const [g, e] = [await stats(goodShot, {}), await stats(errShot, {})];
  check(e.lumVariance > 50, `preview blank after error (variance ${e.lumVariance})`);
  check(Math.abs(e.lumVariance - g.lumVariance) / g.lumVariance < 0.25, `preview changed after error (${g.lumVariance} → ${e.lumVariance})`);
  writeFileSync(join(EV, 'error-state.png'), await ap.screenshot());
  await ap.fill('#code', good);
  await ap.waitForFunction(() => !document.querySelector('#gutter mark.gutter-error'));
  await studioReady(ap);
  record('error keeps last good scene', true, { line: marked, overlay, log: await ap.textContent('#log').catch(() => ''), previewVariance: [g.lumVariance, e.lumVariance] });
});

// ── 6. GPU chip shows a state ───────────────────────────────────────────────
await step('gpu chip', ap, async () => {
  const state = await ap.getAttribute('#st-gpu', 'data-state');
  check(['gpu', 'unknown', 'software'].includes(state), `state ${state}`);
  const label = (await ap.locator('#st-gpu-label').isVisible()) ? await ap.textContent('#st-gpu-label') : await ap.textContent('#st-gpu-help-link');
  record('gpu chip', true, { state, label, backend: await ap.textContent('#st-gpu-backend') });
});

// ── 7. Still at 8 samples, export to the task, the Diorama look ─────────────
const CHECKER = [
  'camera({ pos: [0, 40, 0.01], target: [0, 0, 0], fov: 60 })',
  'sun({ intensity: 3 })',
  // Vertical stripes: every image row sees the same pattern, so only the look changes row sharpness.
  "terrain({ size: 120, segments: 600, height: (x, z) => (Math.floor(x) & 1) * 0.3, low: 'rgb(25, 25, 25)', high: 'rgb(235, 235, 235)', blend: [0.1, 0.2] })",
  '',
].join('\n');
async function stillExport(label) {
  await ap.click('#mode [data-mode=still]');
  await ap.selectOption('#still-samples', '8');
  await ap.waitForFunction(() => { const p = document.getElementById('progress'); return p && !p.hidden && Number(p.max) === 8 && Number(p.value) === 8; }, null, { timeout: 60000 });
  const before = (await rpc('getAllTaskFiles', { task_id: TASK })) || [];
  await ap.selectOption('select[aria-label]:near(#export)', 'task').catch(async () => {
    await ap.locator('#export').locator('xpath=preceding-sibling::select[1]').selectOption('task');
  });
  await ap.click('#export');
  await ap.waitForFunction(() => document.querySelector('#export + output')?.textContent === 'PNG attached.', null, { timeout: 60000 });
  const files = (await rpc('getAllTaskFiles', { task_id: TASK })) || [];
  const added = files.find((f) => !before.some((b) => b.id === f.id));
  check(added, 'no new file on the task');
  const png = Buffer.from(await rpc('downloadTaskFile', { file_id: added.id }), 'base64');
  writeFileSync(join(EV, `export-${label}.png`), png);
  await ap.click('#mode [data-mode=live]');
  await studioReady(ap);
  return { file: added, png };
}
const STRIPS = { top: [0.03, 0.08], band: [0.47, 0.53] };
await step('still export + look on', ap, async () => {
  await ap.fill('#code', CHECKER);
  await studioReady(ap);
  await ap.waitForFunction(() => document.getElementById('st-look')?.getAttribute('aria-pressed') === 'true');
  const { file, png } = await stillExport('look-on');
  check(png.subarray(1, 4).toString() === 'PNG', 'attached file is not a PNG');
  const s = await stats(png, STRIPS);
  check(s.top < s.band, `top (${s.top.toFixed(1)}) not blurrier than band (${s.band.toFixed(1)})`);
  record('still 8 export attached to task', true, { name: file.name, size: file.size, task: TASK });
  record('look on: top blurrier than band', true, { top: s.top, band: s.band, ratio: s.top / s.band, size: [s.width, s.height] });
});
await step('look(false) via switch', ap, async () => {
  await ap.click('#st-look');
  await waitFor(async () => /look\(false\)/.test(await ap.inputValue('#code')), 5000, 'look(false) written');
  await studioReady(ap);
  await ap.waitForFunction(() => document.getElementById('st-look')?.getAttribute('aria-pressed') === 'false');
  const { png } = await stillExport('look-off');
  const s = await stats(png, STRIPS);
  const diff = Math.abs(s.top - s.band) / Math.max(s.top, s.band);
  check(diff <= 0.10, `top ${s.top.toFixed(1)} vs band ${s.band.toFixed(1)} differ by ${(diff * 100).toFixed(1)} %`);
  record('look(false): rows within 10 %', true, { top: s.top, band: s.band, diff });
});

// ── 8. Chat through the stub: applied code, then undo ───────────────────────
await step('chat apply + undo', ap, async () => {
  const before = await ap.inputValue('#code');
  await ap.click('#chat-tab');
  await ap.fill('#prompt', 'Add a glowing orb above the middle');
  await ap.click('#send');
  await waitFor(async () => (await ap.inputValue('#code')).includes(CHAT_APPEND), 60000, 'chat edit applied');
  await studioReady(ap);
  const reply = await ap.textContent('#chat-log');
  await ap.waitForSelector('#undo:not([disabled])');
  await ap.click('#undo');
  await waitFor(async () => (await ap.inputValue('#code')) === before, 5000, 'undo restored code');
  record('chat apply + undo', true, { reply: reply.trim().slice(0, 120), stubRequests: fakeAi.requests.length });
});

// ── 9. Evidence matrix: desktop and phone, light and dark ───────────────────
await step('matrix', ap, async () => {
  const state = await admin.ctx.storageState();
  const shots = [];
  for (const [vp, viewport] of [['desktop', { width: 1280, height: 800 }], ['phone', { width: 390, height: 844 }]]) {
    for (const scheme of ['light', 'dark']) {
      const { ctx, page } = await context(viewport, scheme, state);
      for (const [screen, url, ready] of [
        ['gallery', q({ controller: 'SceneController', action: 'gallery', plugin: 'Diorama', project_id: PROJECT }), '.diorama-gallery'],
        ['studio', q({ controller: 'StudioController', action: 'show', plugin: 'Diorama', scene_id: galleryScene }), '#run:not([disabled])'],
      ]) {
        await page.goto(url);
        await page.waitForSelector(ready, { timeout: 30000 }).catch((e) => { throw new Error(`${screen} ${vp} ${scheme}: ${e.message}`); });
        await page.waitForTimeout(1500);
        const png = join(EV, `${screen}-${vp}-${scheme}.png`);
        const webp = join(OUT, `${screen}-${vp}-${scheme}.webp`);
        await page.screenshot({ path: png });
        execFileSync('convert', [png, '-strip', '-quality', '80', webp]);
        rmSync(png);
        shots.push({ webp, kb: Math.round(statSync(webp).size / 1024) });
      }
      await ctx.close();
    }
  }
  record('matrix', true, shots);
});

await browser.close();
fakeAi.server.close();
const pluginErrors = consoleErrors.filter((e) => !/ShadcnTheme/.test(e.src));
writeFileSync(join(EV, 'results.json'), JSON.stringify({ results, consoleErrors }, null, 2));
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed; console errors: ${pluginErrors.length}`);
for (const e of pluginErrors) console.log('  console:', e.text.slice(0, 200), e.src);
process.exit(failed.length || pluginErrors.length ? 1 : 0);
