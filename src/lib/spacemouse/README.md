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
permission. If permission is undecided, connection starts on the first viewport
click. After starting 3DxWare or changing browser permissions, reopen the model
or toggle SpaceMouse to retry.

Browsers require trust in the driver's local certificate. On macOS, Electron can
also accept the exact, unexpired certificate installed by 3DxNLServer at
`/Applications/3Dconnexion/3DxNLServer/server.crt` when its IP matches the driver.

## Driver SDK

The vendored [3DconnexionJS 0.8.0 bridge](../../../public/vendor/3dconnexion.min.js)
comes from the 3Dconnexion Software Development Kit. Its license notice is in
the file header. It discovers the 3DxNLServer WebSocket at `127.51.68.120:8181`.

## Validation

Run `npm run test:unit -- src/lib/spacemouse` for camera and
connection lifecycle regressions with a fake driver. These tests do not require
Wasm, a driver installation, or physical hardware.

On Windows and macOS, test orbit, pan, zoom, roll, and alternating with mouse
input. Switch projection, enter and exit a sketch, change the focused view, and
restart 3DxWare during use. On macOS, also enable SpaceMouse with a view already
open when Electron needs the installed driver certificate.
