# Vendored libraries

Every file under `Assets/vendor/` is listed here with its SHA-256; `Test/VendorTest.php` fails
on a missing, changed or unlisted file. Files are copied unmodified from the npm tarball
fetched with `npm pack <pkg>@<ver> --ignore-scripts` (no install, no scripts run).

## three 0.187.0

- **Licence:** MIT (`three@0.187.0/LICENSE`)
- **Published:** 2026-10-30 (27 days old when vendored on 2026-11-27; rule: at least 14 days)
- **Tarball integrity:** `sha512-Qiu7R+Cmh8CstZsY1uJOSWnVlfo7ZtNLV7mF8Jltk3LB3AtDu9cRZlcnRKkAk8Y4z6KKw35z7Y7Urd7jWY8etA==` (matches the registry's `dist.integrity`)
- **Checks:** no `preinstall`/`install`/`postinstall` scripts; maintainers mrdoob and mugen87, unchanged.
- **Import map:** `three` → `three@0.187.0/build/three.module.js`; `three/addons/` → `three@0.187.0/addons/`. `three.module.js` imports `./three.core.js`, so both ship together.

| File | SHA-256 |
| --- | --- |
| `three@0.187.0/addons/controls/OrbitControls.js` | e7fca2fe9e7670a828af9b28084669a5909445b7f36f1f26cee9bf8f2961c32c |
| `three@0.187.0/addons/loaders/GLTFLoader.js` | 532ac726e120039acbcd6cf54328c57acbf7b438176afaa6951257126d11bff1 |
| `three@0.187.0/addons/objects/Sky.js` | 34121b60a3bd9adc004a5a637f6135e9d2b72757eeb9e476ae1988fe2db6a9fb |
| `three@0.187.0/addons/objects/Water.js` | 3386670ba86003a32f5efe449041bd108d4cf1e0661849caa814741a2aaf395b |
| `three@0.187.0/addons/utils/BufferGeometryUtils.js` | 7bda2a8ba836b2bcf67cb938d4b9e1bb5d1b1bc616817103ed858c0b58296ce7 |
| `three@0.187.0/addons/utils/SkeletonUtils.js` | b1632a703206c3d830de9fcbe515696770d04b71a15ee6b50afa6d2c3298c86f |
| `three@0.187.0/build/three.core.js` | 613e370f76638fdef83926642bf256dc9615684922de1ce1f63a8583e5d78578 |
| `three@0.187.0/build/three.module.js` | 104f56145899722094556490d787aae0617cc2fc3382f31df02d724ea1aee341 |
| `three@0.187.0/LICENSE` | 8b378ebe60e2fe500158cb0ac71cb5e8b7d92953c2abcc63a0eb90499653b5bc |
