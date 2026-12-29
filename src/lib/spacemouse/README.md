# SpaceMouse plugin

SpaceMouse navigation for local Modeling views.

## Setup

1. Install and start the [3Dconnexion driver](https://3dconnexion.com/us/drivers/).
2. Check that **Use Local Renderer** is enabled in user modeling settings. It
   is on by default.
3. Enable **SpaceMouse** in **Settings > Modeling**.
4. Open a model and click the viewport. If the browser asks for local network
   access, allow it. Adjust navigation mode, sensitivity, and axes in 3DxWare.

SpaceMouse connects automatically on desktop and in browsers with loopback
permission. If permission is undecided, click the viewport to connect.
SpaceMouse retries automatically when 3DxWare is unavailable or disconnects.
If you previously denied loopback access, allow it in the browser's site settings
and reopen the model.

Browsers require trust in the driver's local certificate. On macOS, Electron can
also accept the exact, unexpired certificate installed by 3DxNLServer at
`/Applications/3Dconnexion/3DxNLServer/server.crt` when its IP matches the driver.

## Driver SDK

The plugin loads the official
[3DconnexionJS 0.8.0 SDK](https://www.npmjs.com/package/@3dconnexion/3dconnexionjs/v/0.8.0)
when it connects. It uses HTTPS on `127.51.68.120:8181` to discover the
3DxNLServer WebSocket port. The SDK package includes its license terms.

## Validation

Run `npm run test:unit -- src/lib/spacemouse` for camera and
connection lifecycle regressions with a fake driver. These tests do not require
Wasm, a driver installation, or physical hardware.

On Windows and macOS, test orbit, pan, zoom, roll, and alternating with mouse
input. Switch projection, enter and exit a sketch, change the focused view, and
restart 3DxWare during use. On macOS, also enable SpaceMouse with a view already
open when Electron needs the installed driver certificate.
