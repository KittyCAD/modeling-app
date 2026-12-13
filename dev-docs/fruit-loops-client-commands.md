# Local Fruit Loops for Zookeeper

The desktop commands use the configured Zoo environment and require Zookeeper client-command support there. The smoke test below uses Zoo dev, a dev account with `zookeeper_client_commands`, and a synthetic project.

## Run

1. In Fruit Loops, run `./situs setup-native`.
2. In modeling-app, install dependencies and run `npm run build:wasm:dev` if Wasm is missing. Add these settings to the ignored `.env.development.local`. Use the absolute path to `native/run-cnc-reports` and read the revision from `.runtime/cnc-runner*/analysis-situs-revision` in Fruit Loops.

   ```dotenv
   VITE_ZOO_BASE_DOMAIN=dev.zoo.dev
   VITE_ZOO_API_BASE_URL=https://api.dev.zoo.dev
   VITE_KITTYCAD_WEBSOCKET_URL=wss://api.dev.zoo.dev/ws/modeling/commands
   VITE_ZOOKEEPER_WEBSOCKET_URL=wss://api.dev.zoo.dev/ws/ml/copilot
   VITE_ZOO_API_TOKEN=YOUR_DEV_TOKEN
   VITE_ZDS_DFM_RUNNER=YOUR_ABSOLUTE_RUNNER_PATH
   VITE_ZDS_DFM_ANALYSIS_SITUS_REVISION=YOUR_INSTALLED_REVISION
   ```

3. Run `npm run tron:start`.

## Smoke test

1. Open a copy of the [synthetic pocket](fruit-loops-example/) and ask Zookeeper to use Fruit Loops to measure the pocket and locate its controlling KCL. Expect a 7 mm depth with no cutter specified.
2. For a tool-specific check, evaluate a 1.5 mm cutter. Authorize changing only `pocketFloor` from 7 mm to 9 mm, then rerun with the same cutter and compare. Expect **flagged → pass**, **7 → 5 mm**, and **4.67× → 3.33×**.

The tool-specific before-and-after workflow passed live on Zoo dev. The [opt-in Playwright replay](../e2e/playwright/fruit-loops-client-commands.spec.ts) uses `ZDS_TEST_FRUIT_LOOPS=1`.

