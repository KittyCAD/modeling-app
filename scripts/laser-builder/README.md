# Multi-file plugins in Plugin Builder

Open [laser-planner.zds.ts](planner/laser-planner.zds.ts) in an ordinary project folder.
The entry uses the same metadata as Hello. Instead of an activation function,
it declares an `editor` with local controller and view paths. Builder reads
these fields without running the file. Renaming the folder has no effect.

**Files** lists the entry, both declared modules and their static imports.
**Build preview** reads current editor text, including unsaved changes, and
uses the project copy for closed documents. **Generated API** shows the
actions and state from the running build.

## Try the laser planner

Sign in and enable **Personal Plugins** in **Settings → Plugins**.
Copy [the six project files](planner/) into any project folder. The local
launcher copies them on first use and leaves edits alone on subsequent runs.
For an existing workshop, use a fresh folder to try the current example.
The nesting and geometry algorithms come from Jordan’s laser planner.
Hello remains the only starter in the command palette.

1. Open `laser-planner.zds.ts` in `Laser planner`. Build a preview and drag
   a part to an empty area of the sheet.
2. Choose **Files** and add this function at the end of `controller.ts`.

   ```ts
   export function spread() {
     repack(12)
   }
   ```

3. Rebuild and open **Generated API**. Look for `actions.spread`.
4. Open `view.tsx` in Project Files. Add a button inside the header.

   ```tsx
   <button onClick={() => actions.spread()}>Spread</button>
   ```

5. Rebuild and click **Spread**. The gap changes to 12 mm. Switch back to
   `controller.ts` and check that the arrangement persists. **Undo** restores
   the previous arrangement. The Text Editor has its own source undo history.

## How a package works

The example declares `controller.ts` and `view.tsx`. A controller exports
a synchronous `state()` function and one function per action. A React view
imports `useController` from `./controller.generated` and default-exports
its component. It uses the same `Drawing` control as any other editor.
The example imports `example.ts`, `nest.ts` and `geometry.ts` from the project.
Each runtime resolves local imports only within the captured package.
Each VM receives only its own dependencies.

The prototype supports up to 32 files including the entry and 500 KB of source.
Use simple names beginning with a letter and containing letters, digits,
underscores or hyphens. Use UTF-8 and keep all modules beside the entry.
Only a small set of React controls, JSON data and synchronous actions are
supported. Rebuilding resets the session. Stop, project closure and plugin
system shutdown release the worker. No personal plugin installation or model
access is included.

On web and desktop, Plugin Builder runs both editable modules in separate QuickJS instances.
Studio renders a bounded tree of supported controls. The view converts parts to polygons, interprets drag distances and chooses
the cut sequence. Studio draws numeric paths and sends gestures back in
drawing coordinates. The preview worker builds from tracked sources as part
of each client build. No example files enter that bundle. The preview has no filesystem or network
API. This experiment uses synthetic parts. See [Keeping design data local](../../src/dev-docs/adr/0002-personal-contributions-and-authority.md#keeping-design-data-local)
before considering confidential designs.

## Local build

From the repo root on macOS with dependencies, the development test login
and the generated WASM available, run the following commands.

```sh
node --test scripts/laser-builder/desktop-worker.test.mjs
cp rust/kcl-wasm-lib/pkg/kcl_wasm_lib_bg.wasm public/
node_modules/.bin/vite build -c vite.main.config.ts --mode development
node_modules/.bin/vite build -c vite.preload.config.ts --mode development
VITE_ZOO_BASE_DOMAIN=dev.zoo.dev node_modules/.bin/vite build -c vite.renderer.config.ts --mode laser-desktop
node --env-file=.env.development.local scripts/laser-builder/try-desktop.mjs
```

The launcher uses a separate profile under
`~/Library/Application Support/ZDS Entry Workshop`. The launcher is optional. Studio can open the same files in any project.

## Drawing in a plugin

Import `Drawing` from `@zoo/ui`. Give it a label, width, height, shapes and
an `onGesture` handler. Each shape needs a unique string ID, an accent index
from 0 to 5 and one or more closed polygons expressed as arrays of [x, y]
points. The origin is the top left. A click reports zero displacement.
Drag distances use drawing units at any zoom. An optional `onFrame` requests
one more step after 600 ms while the drawing stays mounted.

The [renderer](../../src/lib/personalPlugins/preview/Drawing.tsx) limits each
drawing to 256 shapes and 8,000 points. It constructs paths itself. Guest
markup, URLs and arbitrary attributes have no route into SVG. Model access
must never imply permission to transmit design data.

## Studio controls and checks

The isolated view can import `Surface`, `Toolbar`, `Button` and `NumberField` from `@zoo/ui`. A number field takes a visible label and calls its handler with a number. Existing HTML controls inherit the Studio theme too. For example, a view can use the same controller as the planner.

```tsx
import React from 'react'
import { Surface, Toolbar, Button, NumberField } from '@zoo/ui'
import { useController } from './controller.generated'

export default function Controls() {
  const { state, actions } = useController()
  return (
    <Surface>
      <Toolbar>
        <NumberField label="Gap" unit="mm" value={state.stock.gap} onChange={actions.repack} />
        <Button disabled={!state.canUndo} onClick={actions.undo}>Undo</Button>
      </Toolbar>
    </Surface>
  )
}
```

See [Plugin authoring checks](../../src/lib/personalPlugins/quality.md) for a walkthrough of completions, navigation, quick fixes and preview feedback.
