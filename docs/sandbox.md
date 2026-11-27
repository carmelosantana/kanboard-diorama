# Studio sandbox spike

The Studio preview embeds the `StudioController::frame` URL with
`sandbox="allow-scripts"`. Serving a frame document at that URL lets Kanboard
send the restrictive CSP and `X-Frame-Options: SAMEORIGIN` as HTTP response
headers. The parent fetches the two vendored Three.js build files and sends
their text in `load-runtime`. Both ends check the sender window and the per-frame
channel nonce. The parent also checks that the sender origin is opaque.

The frame rewrites the pinned Three.js entry's relative core import and
re-export to a bare specifier, then maps both specifiers to frame-local blob
URLs. It installs the nonce-bearing import map before the first dynamic import.
`ready` follows the WebGL draw call for a rotating-box pose.

## Results

| Browser | Render result | Launch evidence |
| --- | --- | --- |
| Google Chrome 158 via Playwright | Unverified | Chrome exited on crashpad `setsockopt: Operation not permitted`. Disabling crashpad reached another sandbox-denied socket operation in `sandbox_host_linux.cc`. |
| Firefox via Playwright | Unverified | The Playwright Firefox executable was absent. The available system Firefox exited with SIGSEGV when launched by Playwright. |
| WebKit via Playwright | Unverified | The Playwright WebKit executable was absent. The system WebKitGTK MiniBrowser could not open a display. |

Browser startup failed before any frame document loaded. The condition for
replacing the import map with a combined ES module remains untested.

`../testing/run-plugin-tests.sh Diorama && node --test Test/js/bridge.test.cjs`
exited 0. PHPUnit reported `OK (8 tests, 96 assertions)`. Running
`node Test/js/bridge.test.cjs` directly reported four passing bridge cases.

## Reproduce the browser check

Use an isolated, local Kanboard instance with Diorama enabled, Playwright with
its Firefox and WebKit binaries, and Google Chrome available. Set
`DIORAMA_STUDIO_URL` to the instance's
`?controller=StudioController&action=show&plugin=Diorama` URL and
`DIORAMA_STORAGE_STATE` to a local Playwright storage-state file for a signed-in
user. Run the following with `playwright` available on Node's module path. The
check loads the Studio, waits for the draw acknowledgement, and checks the
sandbox and the canvas from within the frame.

```sh
node <<'JS'
const assert = require('node:assert/strict');
const {chromium, firefox, webkit} = require('playwright');

(async () => {
    for (const [name, engine, options] of [
        ['Chrome', chromium, {channel: 'chrome'}],
        ['Firefox', firefox, {}],
        ['WebKit', webkit, {}],
    ]) {
        let browser;
        const errors = [];
        try {
            browser = await engine.launch(options);
            const page = await browser.newPage({storageState: process.env.DIORAMA_STORAGE_STATE});
            page.on('console', message => {
                if (message.type() === 'error') errors.push(message.text());
            });
            page.on('pageerror', error => errors.push(error.message));
            const response = page.waitForResponse(res =>
                new URL(res.url()).searchParams.get('action') === 'frame'
            );
            await page.goto(process.env.DIORAMA_STUDIO_URL);
            const frameResponse = await response;
            assert.equal(frameResponse.status(), 200);
            const headers = frameResponse.headers();
            assert.equal(headers['x-frame-options'], 'SAMEORIGIN');
            assert.match(headers['content-security-policy'], /(?:^|;\s*)connect-src 'none';/);
            const iframe = page.locator('#diorama-frame');
            assert.equal(await iframe.getAttribute('sandbox'), 'allow-scripts');
            await page.locator('#diorama-frame[data-runtime="ready"]').waitFor({timeout: 15000});
            const frame = await (await iframe.elementHandle()).contentFrame();
            const drawn = await frame.locator('canvas').evaluate(canvas => ({
                origin: self.origin,
                width: canvas.width,
                height: canvas.height,
                webgl2: Boolean(canvas.getContext('webgl2')),
            }));
            assert.deepEqual(drawn, {origin: 'null', width: 300, height: 150, webgl2: true});
            console.log(name, browser.version(), 'rendered in the opaque frame');
        } catch (error) {
            console.error(name, error.message, ...errors);
            process.exitCode = 1;
        } finally {
            await browser?.close();
        }
    }
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
JS
```
