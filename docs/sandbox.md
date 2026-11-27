# Studio sandbox spike

The Studio preview loads the frame from the `StudioController::frame` URL so
Kanboard can send the restrictive CSP and `X-Frame-Options: SAMEORIGIN` as HTTP
response headers. The `sandbox="allow-scripts"` attribute gives the frame an
opaque origin. The parent fetches the two vendored Three.js build files and sends
their text in `load-runtime`. Both ends check the sender window and the per-frame
channel nonce. The parent also checks that the sender origin is opaque.

The frame creates blob URLs in dependency order and rewrites each module's
literal import and re-export specifiers to its dependencies' URLs. The frame
creates the core blob first, rewrites `./three.core.js` in the Three.js entry,
then imports the entry by URL. Any supplied add-ons follow the same dependency
resolution. The blob URLs remain valid for the life of the frame.

Firefox rejected a dynamic import map because the module boot script had
already started loading. Specifier rewriting removes that dependency on import
map timing. The frame posts `ready` after the WebGL draw call.

## Results

The orchestrator ran the original loader in Playwright 1.62.1 against a
standalone server with the frame's CSP and `X-Frame-Options` headers.

| Browser | Render result | Evidence |
| --- | --- | --- |
| Chromium 151.0.7922.34 via Playwright (SwiftShader WebGL) | Rendered in an opaque frame with the original loader | Screenshot showed the cube and `self.origin === "null"`. The local fallback check stopped at browser launch with `shutdown: Operation not permitted`. |
| Firefox via Playwright | Refused the dynamic import map. Render check for the fallback is pending with the orchestrator. | With the fallback, the local run reached `WebGLRenderer` in the opaque frame. Firefox exhausted its local WebGL2 driver options. |
| WebKit via Playwright | Render check pending | The orchestrator's host lacks `libavif.so.16`. |

`../testing/run-plugin-tests.sh Diorama && node --test Test/js/bridge.test.cjs`
exited 0. PHPUnit reported `OK (8 tests, 96 assertions)`. Node passed the
bridge and module-loader tests, including dependency ordering.

## Reproduce the browser check

Use an isolated, local Kanboard instance with Diorama enabled and Playwright
with its bundled Chromium, Firefox and WebKit binaries. Set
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
        ['Chromium', chromium, {args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']}],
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
