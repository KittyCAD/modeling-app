# Zoo Play in Zoo Design Studio

In the desktop build, open your project and choose **Design → Play** from the area picker. Play goes straight to the project's saved world. If there's no world, choose **Switch to Modeling** to keep working on the design. Checking for a world creates no game files.

To try a world for the first time, go to **Home → Projects** and choose **Create Project → Create Project from Sample**. In an empty library, choose **Samples**. Search for either project by name. Git must be on PATH.

- **Warehouse 01** opens the production floor. Choose **Travel → Machining**, then press **E** to open a bay's KCL project.
- **Pinewater Lake** opens the lakeside clearing with the ranger. Choose **Travel → KCL Workshop** and press **E** at the bench. Select **Inspect** to rotate the keyboard or **Open a different project** to see your own KCL model. The gates lead to Moonvale and Pocket Rally.

Creating a sample opens a new editable project in Play and saves it in the default **Local Projects** folder (`Documents/zoo-design-studio-projects`). A number is added if the name is already taken. Reopen the saved project from Home to resume your work. Each copy starts with its own history and no saved conversations.

The standalone browser command `npm run playground` opens the smaller Pinewater demo. Use the desktop build for the editable examples and hosted Zookeeper.

After building the desktop app, double-click **Zoo Design Studio - Play.cmd** on Windows. The default hub is **Warehouse 01**. The launcher creates the project once under `Documents\Zoo` and opens this checkout's **Play** workspace. Existing folders and the installed app's URL handler are left alone. Run `& '.\Zoo Design Studio - Play.cmd' --pinewater` in PowerShell to reopen your existing lake.

Local development builds share a ZDS profile. If the old variant is running, finish any edits and close it before launching this build. Otherwise the running process may handle the request. Use your normal Zoo sign-in if prompted.

## Warehouse 01

Click to look around, walk with WASD and run with Shift. Escape releases the mouse. Select **Plan** or press P to see the production floor. Click a bay to walk there. **Travel** also reaches the truck court and the KCL desk. Use **BIM** or I to read the member tag, material, dimensions and center at the crosshair. In **Foundations**, point to inspect, drag to pan and scroll to zoom.

Each bay has its own ZDS folder under `projects/<bay>/`. Press E in a bay, then **Open in new tab** to edit its original KCL. The KCL desk opens the hub's building model. **Change project** remembers an alternate file for that station on this device. Changing the link only changes which file the panel opens. Files, editor drafts and the Play revision have separate lifetimes.

The [design notes](src/lib/playground/warehouse/design/README.md) include drawing scales, provisional code checks and unresolved site and equipment loads. The installed `design` folder also has the IFC4 snapshot. Each child project starts with a 1,200 × 1,000 mm pallet to check units. Machining and assembly areas start empty.

### Test a placement

From this checkout, save the child project's `main.kcl` and run the placement command. Use **Reload** in Play to see the revision. The command always reads the hub's own child file, even if you linked another project for viewing. Clear a bay to remove its geometry while keeping the KCL. The same commands work on a separate hub created with `node scripts/warehouse.mjs create "<new directory>"`.

```powershell
$hub = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'Zoo\Warehouse 01'
node scripts/warehouse.mjs place $hub m01
node scripts/warehouse.mjs clear $hub m01
```

Placement accepts the rectangular member schedules in [the sample](src/lib/playground/warehouse/cad/station.kcl). Keep the local origin at the center of the underside. The visual check reserves 0.5 m at the sides and 1.5 m at the ends of each bay, with a 5.5 m height limit. These are game allowances. Tool travel, rigging routes, guard distances, vibration and slab capacity need separate assessment.

Run `node scripts/warehouse.mjs rebuild $hub` to convert the building's saved member schedule into a new Play revision. It preserves other game files. The conversion uses the local KCL Wasm runtime in mock mode and checks the solid counts. Freeform geometry outside the schedule is unsupported. After changing geometry, review the fixed floor layout, services, travel points and drawings. Use `node scripts/warehouse.mjs ifc $hub "<new file>.ifc"` to export the current building schedule.

For source development, `node scripts/warehouse-cad.mjs` refreshes the template assets. Run `node --test scripts/warehouse.test.mjs scripts/warehouse-cad.test.mjs scripts/warehouse-ifc.test.mjs` to verify. Run `npm run playground:build` followed by `node scripts/warehouse.mjs preview` to make an offline walkthrough at `build/warehouse/index.html`. The preview uses the template. Open the local ZDS project for chat, CAD and persistent changes.

## Working in Pinewater Lake

- Switch the area from **Play** to **Modeling** using the area picker. Choose **Design → Play** to switch back. The workspace picker next to the project name can also restore your Design layout.
- Click the lake to look around. Walk with WASD and press Tab for chat.
- When signed in to Zoo, Play starts with hosted Zookeeper. Each hosted message, queued follow-up or retry can use Zoo credits or incur charges. The ZDS header shows estimated usage. Open **Zookeeper connection** beside chat for **Usage and billing**, Codex or local commands. Your choice lasts for this Play session, including trips through portals.
- Both agents save game edits to **World history**. KCL requests require confirmation before starting a separate project chat turn.
- **World history** shows revisions for the current game. Moonvale and Pocket Rally have independent histories and chats. Use the back arrow to return to Pinewater.

## Where the work lives

| Work | Location |
| --- | --- |
| Play workspace and ZDS registration | [src/lib/playground/registry](src/lib/playground/registry) |
| Runtime, Zookeeper, tests and project storage | [src/lib/playground](src/lib/playground) |
| Play guide and game API | [Play documentation](src/lib/playground/README.md) |
| Active game, version history and chats | `Documents\Zoo\Pinewater Lake\.zoo\playground\` |
| Portal projects | `portals\moonvale` and `portals\pocket-rally` inside that storage folder |

Use the app to edit the active game. Each game's history lives in its project directory. Rebuilding ZDS leaves existing saves alone.

## Rebuild and test

From PowerShell in this folder, build the desktop app and run the Play and desktop tests.

```powershell
npm run tronb:vite:prod
npm run test:unit -- src/lib/playground src/preload.test.ts src/lib/desktop.test.ts --maxWorkers=2
```

For a clean development setup, follow [the ZDS installation instructions](INSTALL.md) for dependencies and generated assets. Git must be on PATH for game history. The launcher runs [scripts/open-zoo-play.cjs](scripts/open-zoo-play.cjs) against the full ZDS main, preload and renderer bundles.

## Replay the four Zookeeper trials

The bookshelf, Moon Moth, driving changes and Dockside outfit are archived test cases. Both checks run offline and leave live games untouched.

Run the prompt tests in any checkout. They use a simulated Zookeeper connection and small sample files to verify the project, version, staged edits and usage events for each turn.

```powershell
npm run test:unit -- src/lib/playground/zooTurn.test.ts
```

To test the original results, use a checkout with the private `local-archive/Zookeeper trials/Pinewater Trials` history, Chrome and the desktop build above. Rebuild after changing the renderer. The script reads the archived revisions directly from Git and plays them in a sandboxed frame in headless Chrome.

```powershell
node --test --test-timeout=45000 scripts/playground-regressions.mjs
```

| Archived revision | What the browser checks |
| --- | --- |
| Pinewater v38 to v39 | Compare the same view beside the hearth. The visible change is concentrated on the bookshelf. |
| Moonvale v2 | Collect the Moon Moth, jump and press **E**. It boosts the first time only. |
| Pocket Rally v11 | Tap to change one lane, hold to cross two and press **Shift** to check how quickly turbo ramps up and down on a fixed course. |
| Pinewater v40 | Press **O** to wear Dockside, then click **Outfit** to restore Ranger. |

The original recordings and response times are in `local-archive/Zookeeper trials/index.html`. These checks replay saved results without sending prompts to the hosted model.
