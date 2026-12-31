# Zoo Play in Zoo Design Studio

In the desktop build, open your project and choose **Design → Play** from the area picker. Play goes straight to the project's saved world. If there's no world, choose **Switch to Modeling** to keep working on the design. Checking for a world creates no game files.

To try a world for the first time, go to **Home → Projects** and choose **Create Project → Create Project from Sample**. In an empty library, choose **Samples**. Search for the project by name. Git must be on PATH.

- **Warehouse 01** opens the production floor. Take Zookeeper’s **First shift** tour, or choose **Travel → Manufacturing** and press **E** to open the bay’s KCL project.
- **Pinewater Lake** opens the lakeside clearing with the ranger. Choose **Travel → KCL Workshop** and press **E** at the bench. Select **Inspect** to rotate the keyboard or **Open a different project** to see your own KCL model. The gates lead to Moonvale and Pocket Rally.

Creating a sample opens a new editable project in Play and saves it in the default **Local Projects** folder (`Documents/zoo-design-studio-projects`). A number is added if the name is already taken. Reopen the saved project from Home to resume your work. Each copy starts with its own history and no saved conversations.

The standalone browser command `npm run playground` opens the smaller Pinewater demo. Use the desktop build for the editable examples and hosted Zookeeper.

After building the desktop app, double-click **Zoo Design Studio - Play.cmd** on Windows. The default hub is **Warehouse 01**. The launcher creates the project once under `Documents\Zoo` and opens this checkout's **Play** workspace. Existing folders and the installed app's URL handler are left alone. Run `& '.\Zoo Design Studio - Play.cmd' --pinewater` in PowerShell to reopen your existing lake.

Local development builds share a ZDS profile. If the old variant is running, finish any edits and close it before launching this build. Otherwise the running process may handle the request. Use your normal Zoo sign-in if prompted.

## One Zookeeper, two uniforms

Press **Tab** at Pinewater and try **“ZK, give yourself a blue bob.”** Open Warehouse 01. She keeps the cut and color under her hard hat. Try **“Wear your hair in a ponytail”** to keep the color or **“Reset your hair”** to return to her original blonde braids. These short requests work with local commands, too.

When you’re signed in to Zoo, Play saves her hair for your account on this device. Other hubs using the shared Zookeeper pick it up automatically. Signed-out play and the standalone demo keep changes for the session. Each project still owns its uniform, gear and conversation. Restoring a game revision leaves her personal look alone.

## Warehouse 01

Zookeeper greets you in reflective workwear and a yellow hard hat. In the factory, press **T** to show or hide the seven-stop tour, **F** to ask her to wait or follow, **G** for a wave or **Shift+G** for a salute. **Tab** opens chat. Local commands include `stay`, `follow`, `wave` and `salute`.

At Pinewater she wears her ranger uniform. Press **G** to cycle through Wave, Salute, Present, Scout and Idle. The salute lasts two seconds in both examples.

Click to look around, walk with WASD and run with Shift. Escape releases the mouse. Select **Plan** or press P and click a destination. **Travel** also reaches the visitor entrance and truck court. Use **BIM** or I to read the member tag, material, dimensions and center at the crosshair. In **Foundations**, point to inspect, drag to pan and scroll to zoom.

Visit the glazed northwest office and press **E** at the overseer’s desk to open the building. Each marked M, A or D bay has its own ZDS folder under `projects/<bay>/`. Press E in a bay, then **Open in new tab** to edit its original KCL. **Change project** remembers an alternate file for that station on this device. Changing the link only changes which file the panel opens. Files, editor drafts and the Play revision have separate lifetimes.

### DFM portals

Choose **Travel → DFM portals** or follow the manufacturing row east. The poster beside **Portal 1** explains how to visit another project. All three gates start unlinked. Each has an 8 × 4 m space on the [floor plan](src/lib/playground/warehouse/design/floor-plan.svg).

Stand on a marked pad or press **P** and select its ID. Press **E** to edit the name and destination together. Choose **Link project**, select a writable local Zoo project folder and press **Save**. Walk through the gate and select **Open project**. A project with `play/game.ts` opens in Play. A CAD-only project with `main.kcl` opens in Design. Switch back to the warehouse tab to return to the pad.

Use **Change** or **Unlink** to update the destination. Clear the name and save to restore its default. Names and links are private to this project on this device. To change the drawing legend, edit `portalLabels` in the building’s KCL and rebuild.

In Play chat, ask Zookeeper to “Name Portal 1 Lake and link it to the existing Pinewater Lake project.” Use the exact name of another Play project in the same parent folder. Zookeeper saves the name in the warehouse revision. A folder selected with **Link project** takes precedence. You can also ask Zookeeper to “Add a fourth portal called Welding” or “Build a welding practice world and connect it to Portal 2.” The default hall has room for three extra gates along the north side of manufacturing. These appear on the in-game plan. Walk through to enter a new world and use **Back** to return.

### Resize the factory

Edit these three lines near the top of the hub’s [main.kcl](src/lib/playground/warehouse/cad/main.kcl). Each count takes a whole number from 1 to 8. The default is 60 × 48 m. The smallest hall is 48 × 48 m. Width grows in 12 m steps to fit the longer row. The north row reserves one section for the office and one for the three portals. The south row always includes packaging station P01.

```kcl
manufacturingCount = 3
assemblyCount = 2
deliveryCount = 2
```

Save in Design, then run the following from this checkout and use **Reload** in Play.

```powershell
$hub = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'Zoo\Warehouse 01'
node scripts/warehouse.mjs rebuild $hub
```

Rebuild evaluates the KCL with local Wasm in mock mode, checks the solid counts, updates the layout and building together in Play and issues plans and IFC under `design/play-v<revision>/`. Existing CAD files stay in place. New stations start with a 1,200 × 1,000 mm pallet for unit checks. Shortening a row retires links and keeps the project folders, ready to use again. Clear any placed model in a retiring bay first. Restoring a Play revision changes the game only. It does not roll back saved CAD files.

The [design notes](src/lib/playground/warehouse/design/README.md) cover access, material flow, provisional code checks and unresolved site and equipment loads. The supplied sheets and IFC in the root of `design/` document the starting layout.

### Test a placement

From this checkout, save the child project's `main.kcl` and run the placement command. Use **Reload** in Play to see the revision. The command always reads the hub's own child file, even if you linked another project for viewing. Clear a bay to remove its geometry while keeping the KCL. The same commands work on a separate hub created with `node scripts/warehouse.mjs create "<new directory>"`.

```powershell
$hub = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'Zoo\Warehouse 01'
node scripts/warehouse.mjs place $hub m01
node scripts/warehouse.mjs clear $hub m01
```

Placement accepts the rectangular member schedules in [the sample](src/lib/playground/warehouse/cad/station.kcl). Keep the local origin at the center of the underside. The visual check reserves 0.5 m at the sides and 1.5 m at the ends of each bay, with a 5.5 m height limit. These are game allowances. Tool travel, rigging routes, guard distances, vibration and slab capacity need separate assessment.

The converter reads rectangular schedule members. Freeform geometry outside the schedule is unsupported. Use `node scripts/warehouse.mjs ifc $hub "<new file>.ifc"` to export the current building schedule separately.

For source development, `node scripts/warehouse-cad.mjs` refreshes the template assets. Run `node --test scripts/warehouse.test.mjs scripts/warehouse-cad.test.mjs scripts/warehouse-ifc.test.mjs` to verify. Run `npm run playground:build` followed by `node scripts/warehouse.mjs preview` to make an offline walkthrough at `build/warehouse/index.html`. The preview uses the template. Open the local ZDS project for chat, CAD and persistent changes.

## Working in Pinewater Lake

- Switch the area from **Play** to **Modeling** using the area picker. Choose **Design → Play** to switch back. The workspace picker next to the project name can also restore your Design layout.
- Click the lake to look around. Walk with WASD and press Tab for chat.
- When signed in to Zoo, Play starts with hosted Zookeeper. Use **Steer** or **Ctrl+Enter** to correct an edit in progress. **Enter** queues a follow-up. Play keeps interrupted prompts in chat history. Each hosted message, steering correction, queued follow-up or retry can use Zoo credits or incur charges. The ZDS header shows estimated usage. Open **Zookeeper connection** beside chat for **Usage and billing**, Codex or local commands. Your choice lasts for this Play session, including trips through portals.
- Both agents save game edits to **World history**. KCL requests require confirmation before starting a separate project chat turn.
- **World history** shows revisions for the current game. Moonvale and Pocket Rally have independent histories and chats. Use the back arrow to return to Pinewater.

## Where the work lives

| Work | Location |
| --- | --- |
| Play workspace and ZDS registration | [src/lib/playground/registry](src/lib/playground/registry) |
| Runtime, Zookeeper, tests and project storage | [src/lib/playground](src/lib/playground) |
| Play guide and game API | [Play documentation](src/lib/playground/README.md) |
| Game source | `play\game.ts` and its supporting files inside each project |
| Pinewater portal projects | `projects\moonvale` and `projects\pocket-rally` |
| Local version history and chats | `.zoo\playground\` inside each project |

To share a hub, include `project.toml`, `play\`, and any CAD files and subprojects. Leave out each `.zoo\playground\` folder. The recipient gets the current source and starts a new history.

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
