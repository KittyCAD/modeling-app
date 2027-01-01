# Playwright tests

- Reuse the fixture that owns the part of the app you are testing. Put shared low-level helpers in focused modules under `lib/`.
- Reuse existing KCL fixtures or samples from `public/kcl-samples/`. Add a new fixture only when existing ones cannot cover the behavior under test.
- Prefer `@web` for new tests unless they cover desktop-only behavior. Add `@browsers` when a web regression test should run on all supported browsers.

## Running tests

See [CONTRIBUTING.md](../../CONTRIBUTING.md#playwright-tests) for setup and run commands.

- For web Playwright runs, set `TARGET=web`. The `chrome` Playwright project name alone does not select the web fixture path; without `TARGET=web`, the shared fixture still tries to launch Electron.
- On NixOS, Playwright may not find branded Chrome at its default `/opt/google/chrome/chrome` path. Use `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/run/current-system/sw/bin/google-chrome-stable` when running the `chrome` project locally.
- If desktop Playwright e2e tests fail locally because Electron cannot launch with symptoms like `bad option: --remote-debugging-port=0`, `Authorization required, but no authorization protocol specified`, or `Missing X server or $DISPLAY`, forward the desktop X11 session variables. This can be necessary on NixOS even when the command works in an interactive terminal. For example: `env -i HOME=$HOME USER=$USER DISPLAY=$DISPLAY XAUTHORITY=$XAUTHORITY XDG_RUNTIME_DIR=$XDG_RUNTIME_DIR DBUS_SESSION_BUS_ADDRESS=$DBUS_SESSION_BUS_ADDRESS XDG_SESSION_TYPE=${XDG_SESSION_TYPE:-x11} PATH=$PATH /run/current-system/sw/bin/bash -lc 'cd <repository-root>/modeling-app && npx playwright test ...'`.
