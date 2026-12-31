# Play in Zoo Design Studio

Open a local project in the desktop build of Zoo Design Studio. Click the area name (such as **Modeling** or **3D Viewer**) and choose **Design → Play**. This replaces only that area. Choose **Modeling** to switch back. The **Play** workspace starts with Design’s side panels collapsed. Click a side icon to expand a panel, or choose **Design** beside the project name to return to your saved Design layout. A folder containing only a Play game can appear in Local Projects without a KCL file. Ranger opens only the game.

Play opens the selected project's saved world. A project with no game offers **Switch to Modeling**. Checking for a world leaves the project's files untouched. In the desktop app, use **Create Project from Sample** on Home to create **Warehouse 01** or **Pinewater Lake** in the default Local Projects folder. Open the saved project again to resume it in Play.

Each game chooses its renderer, camera, controls, objectives and interface. **Restart** starts the loaded game over. **Reload** reads the latest saved revision and offers the previous state to the game. **Pause** appears when the game supports it.

In Pinewater Lake, choose **Travel → KCL Workshop**. Approach the workbench and press **E** or click the mat. Scroll or use the arrow keys, then press **E**, **Enter** or click to choose an action. **Inspect** lets you drag to orbit the model and adapt tools with Zookeeper. **Open in Modeling** opens the original file in a new Design tab. **Open a different project** lets you pick another local KCL file and remembers it for this game. Press **E** during inspection to reopen the wheel or **Escape** to return to the workshop.

Ask Zookeeper in Play to restyle the workbench wheel or change its controls. The game saves the artwork and input in `benchWheel.ts` and `benchWheel.css`, so **World history** can restore earlier designs. The read-only demo and older saves without a menu hook use the bundled wheel.

While you’re in the workshop, Design Studio watches the local project, including imported parts and open edits. It runs the selected file using your Zoo session and requests the same visual glTF export as local rendering. The game receives the mesh and colors. Larger models scale down to fit the mat, and the wall drawing shows the original dimensions in millimeters. A failed edit leaves the last successful model in place. Correct the file or use **Retry render** to try again.

Press Tab to talk to Zookeeper over the game. Recent messages appear above the input and scroll without changing the camera view. Enter sends a message and Shift+Enter inserts a line break. Press Tab again to return to play with your draft intact.

During desktop edits, chat shows the elapsed time, current activity and Zookeeper’s short plan when available. Play saves your message when the edit starts and adds each accepted correction to the same entry. If you cancel or lose the connection, you can still find the message in chat history. A retry fills in the reply on that entry. Only completed exchanges can become context for future requests.

While Zookeeper is working, use **Steer** or **Ctrl+Enter** to redirect the current draft with a text correction. You can also choose **Steer** beside a queued text message. Zoo interrupts the current response and sends the correction in the same conversation, keeping staged edits. Codex resumes in the same unpublished folder. Play checks and saves the corrected draft once.

Use **Enter** to queue a separate follow-up, including image attachments or corrections after saving starts. Queued requests run in order using the latest game and chat. **Cancel** stops the current request. A failed request pauses the queue until you retry or remove it. The queue lives in the open Play area and survives closing chat with Tab.

Play checks startup for full game replacements before saving an edit. A startup check can wait for Play to become visible again. You can cancel the edit while it waits. Closing the project or quitting ZDS ends that session.

The version button shows the running version and an arrow to a pending replacement. If the replacement fails, **Retry** loads the latest save again while keeping the old game and chat available. **World history** can restore an earlier save.

The standalone Windows player and desktop workspace share a project format, game runtime, Codex editor and chat archive. KCL handoffs use the open ZDS project. The Play area requires a writable local project. Run `npm run playground` for the separate Pinewater browser demo.

## Game interface

Mark temporary hints and controls inside `#hud` with `data-play-prompt` to hide them during chat. The host sets `data-chat-open` on the HUD while chat is open.

Home opens a local project directly in Play when its root `project.toml` sets `default_workspace = "playground"` and it has a `play/game.ts` entry point. KCL is optional. Explicit file and workspace choices take priority. Pinewater looks for `projects/diy-macro-keyboard/main.kcl` inside its own folder and otherwise uses the bundled preview. A file picked explicitly at the bench takes priority.

The [starter](standalone/starter/README.md) shows the project API. Draw a game using the sandbox's canvas or DOM, then call `window.playground.ready()`. Tab chat, world history and project switching work without custom hooks. The optional `attach()` hooks carry state across updates and expose game-specific actions. Games can supply their own `play.json` for help text, Travel destinations and the optional object workbench. See [Pinewater's menus](standalone/play.json). Menus follow the active game revision on load, edit and restore. Older lake saves keep their original menus.

## Windows player

Run `npm run playground:desktop` to package the unsigned player. Keep the folder alongside `out/playground/win-unpacked/Zoo Playground.exe`. Close the app before rebuilding. Set `PLAYGROUND_EDITION=Ranger` to package the Ranger edition in `out/playground-ranger`. Edition names select an Electron profile. Open a specific project with `--project "C:\path\to\project"`. Its parent directory must already exist.

With no argument, the player opens **Zoo/Pinewater Lake** under the system Documents folder. On first open it copies an existing `worlds/pinewater.git` from that edition's app data if present. The old repository stays in place as a backup. A fresh project starts from the shared starter in `scripts/playground-seed.mjs`. It never inherits custom edits from another game.

## Project storage

Keep the editable game in `play/`, including `game.ts`, optional `play.json` and supporting files. Play records external source edits when it next reads the world. Saves and restores update those same files. Share the project without `.zoo/playground/` to leave local history and chats behind.

Install Git on PATH. On first use, Play creates local history in `.zoo/playground/world.git`. Opening a legacy game extracts its latest revision into `play/`. To restore earlier source as a new revision, ask Zookeeper to roll back or open **World history**. History works offline.

Completed Play conversations are kept as text in `<project>/.zoo/playground/chats/`. **Chat history** shows recent and archived conversations. Reopen a recent conversation, restore an archived one, or use **New chat** for a fresh context. Reopening the app loads the most recent unarchived conversation. Chat messages and archive actions create no game commits. Rolling back a game leaves its chats intact. Attachments and unsent drafts are held in memory. Project folders in a synced directory can sync their local Git and chat files.

## Hub projects

A local ZDS hub can hold its own `main.kcl`, nested project folders and a Play game. [Warehouse 01](../../../ZOO-PLAY.md#warehouse-01) is the default Windows hub. The game can call `playground.inspectBench('main')` to show the building project or `playground.inspectBench('m01')` for `projects/m01/main.kcl`. Station names use the same portable slug rules as portals. The host resolves files and requires an explicit click to open Design. Each station can remember an independent file selection per hub. Returning to Play calls `visit` with the station ID. No station path or file contents go to the game.

### One Zookeeper across hubs

Hair color and style belong to the player’s [Zookeeper profile](registry/keeperProfile.ts). Play’s integration keeps one profile across projects. It uses `personalStorage` for the signed-in account and environment on this device. A separate session profile covers guests. Signing out releases the saved profile. The same user can reopen either hub to pick up the saved look. See [the chat examples](../../../ZOO-PLAY.md#one-zookeeper-two-uniforms).

Only Play chat can save an appearance change. The host handles short requests directly and accepts a validated `zk.hair` command from a connected agent for a hair request in the original hub. It checks the active project and profile before applying the change. Only the style and color reach the rig and its portrait. Outfit, position and interactions stay local to the game. A hair change creates no game revision.

Every supplied hub uses [the same avatar factory](standalone/hubKeeper.ts). Its stable sandbox import is `@zoo/keeper`. In a hub’s editable `keeper.ts`, import `createKeeper` and pass it a Three.js scene and `'ranger'` or `'workwear'`. Keep scene navigation and interactions separate from that file. For example, the warehouse owns [following and gestures](warehouse/shiftGuide.ts), while Pinewater owns canoe and butterfly behavior. Blank games and independent portal games choose their own characters.

- [Play’s Plankton integration](registry/index.ts) owns the project area, observes the active account and project services, and cancels pending account work when the provider changes or Play closes. The project bridge owns KCL access. Character code receives no credentials, file handles or shared chat state.
- [The frame](standalone/frame.ts) supplies one library implementation alongside `@zoo/humanoid`. The read-only demo imports it directly when it opens. These are two ways to run the same code. No mutable character lives in the registry. A project’s history can change her outfit without editing another project.
- Each call creates a new skeleton, materials, pose and animation state. Set `root.position.x` and `.z` and call `animate(time, dt, target, moving, working, floorHeight, gesture)` in seconds and metres. Draw a frame with `materialReady()` before signaling ready. Use the named Zookeeper root and head for portraits. Save navigation in the project view. On close, detach any local props, call `dispose()` and release the renderer.
- The shared implementation follows the installed Play build. Git versions track the local adapter, not the application binary. Earlier saves that supply their own `keeper.ts` and rig still compile unchanged. To adopt the shared rig in a customized game, preserve local attachments and behavior, swap the constructor, update any pose imports and verify the result in a new revision before retiring old assets.

## Portal projects

Warehouse 01 supports both local project links and new Play worlds. Press **E** on a pad to change its name or link a project folder. See [DFM portals](../../../ZOO-PLAY.md#dfm-portals). The warehouse declares gate IDs on attachment and uses `playground.projectPortal` to request the host's edit or open dialog. Only the active parent game can request this dialog. The desktop host owns the picker, confirmation and tab navigation. It sends the frame only the ID, link status and player-entered name. A local link takes precedence over the shared destination in `play/portals.json`. Unlinking restores the shared destination.

The Moonvale gate on the east treeline opens a 2D platformer in the same Play area. It switches the running game, agent context, chat and Git history. Use **A/D** to run, **Space** to jump, and either gate or the toolbar back button to return. A return restores the landing pose, selected conversation and draft in the parent. Finish a pending edit before switching.

Declare a destination with a self-contained `play/portals/<slug>/game.ts` and its dependencies. Use `playground.portal(slug, returnView)` at the crossing and `playground.exitPortal()` in the destination. The host accepts only a declared lowercase slug from the active game. The template seeds a new `projects/<slug>/` project on first visit. Subsequent visits use that project's own source, history and chats. Older destinations in `.zoo/playground/portals/` still open if there is no matching subproject. The current implementation supports one level of destinations and return trips.

### Live changes in Ranger

Ranger discovers top-level JS, JSX, TS and TSX files under `live/`. Each file exports a synchronous `mount({ root, hud, walls, camera, canvas, signal, state })`. Add Three.js objects to the group, UI to the HUD and collision rectangles to the walls array. Bind events with `{ signal }`. Return optional `tick(dt, time)` and `dispose()` functions. Store cloneable gameplay values in `state` to carry them across replacements. Keep shared helpers in subdirectories. The flock and the fireplace in Pinewater are working examples.

The compiler follows imports in both revisions. It stages just the affected modules inside the sandbox and cleans up the replaced objects, materials, event handlers and HUD on success. Keep side effects inside the layer and treat the camera as borrowed. A failed mount discards staged resources. Full scene replacements, including core code changes, retain the previous view until the next scene draws. Private module state starts fresh on a full scene replacement or after removal.

Small imported JSON files automatically supply current values to the player view. Zookeeper can change several values together using an exact prior value and path for each. One invalid replacement rejects the batch. Zookeeper gets one chance to repair a rejected data request. The game can provide its own hints for larger datasets. Arbitrary source edits and version restores use the same compiler and update path.

For decorative glows, use an emissive surface or a transparent sprite. Changing the number of lights can trigger shader compilation across the scene. Use a light when it needs to illuminate surrounding geometry.

### Editing with hosted Zookeeper

In writable local projects in desktop ZDS, Play defaults to hosted Zookeeper when you’re signed in to Zoo. **Zookeeper connection** beside chat lets you switch to Codex or local commands. Your selection lasts for the open Play area, including portal visits. If your account changes, choose a connection again. If you start drafting before Zoo connects, that chat stays on its current connection until you switch. Standalone and browser previews have no hosted game editor.

Hosted messages use your Zoo plan and may incur charges. Check the usage meter in the ZDS header, or open **Usage and billing** in the connection menu. Each send, steering correction, queued follow-up and retry starts a separate request. Play stops on a connection or billing error. It never automatically resends a hosted request through Codex. Usage can accrue even if you cancel or the draft fails validation. **World history** and direct version restores run locally.

Play sends the prompt, attached images, scene data, up to 12 recent exchanges from this chat and the entry source for small games. For requests that refer to your view, like “what am I looking at?” or “remove the flowers right here”, the composer indicates that Play will include a compact image of the game canvas. Play captures it when that turn starts, including on a retry. Other prompts skip the capture. The image excludes the chat panel, other ZDS areas and the desktop. If the canvas is unavailable or you attached six images, Zookeeper can still use the scene data and your attachments. Use **Capture game view** to pin a particular moment before moving.

The agent can read and change game files through Play tools. Choose **New chat** before switching agents if you want to start without previous messages. Keep secrets out of game files and chat. Each turn uses a separate hosted conversation. Steering continues that conversation with the original view and references. Queue a follow-up to capture a fresh view. The local Play archive provides continuity and omits images.

Stay in the same game while Zookeeper responds. Play checks the saved version before applying edits, compiles the change and checks startup for full replacements. Use **World history** to undo an edit. The hosted agent has no CLI or automatic preview passes. Explicit CAD handoffs start a separate project request after review.

### Editing with Codex

The desktop editor uses GPT-6.3-Astra with medium reasoning effort and prefers the Codex desktop CLI when installed. Use an account and CLI with access to that model. Submitting text uses the [CLI’s saved sign-in](https://developers.openai.com/codex/auth/) and consumes Codex usage. Codex gets your prompt, up to 12 recent exchanges, recent revision titles, camera pose, target, nearby landmarks and playtest state. It can read and change the game files using the shell and file editing tools in a temporary workspace. Avoid entering secrets.

Each turn uses [codex exec](https://developers.openai.com/codex/noninteractive/) with workspace writes, no approval prompts, and user configuration, web search, hooks, plugins and apps disabled. Only the host writes Git history. The game runs in a sandboxed browser frame with Three.js, React, CSS and local modules. The editor accepts up to 256 text files totaling 5 MiB. Use `game.css` for in-game UI. Only the standalone player also applies `interface.css` to the host controls. Native sign-in, Git, and the app bridge stay outside the game. Syntax and import checks do not guarantee that a game will run correctly.

### Character design and visual feedback

Use **Attach reference images** or paste into desktop chat. **Capture game view** captures the game canvas, including a full-screen canvas in a portal game. Up to six images go to Codex with the current message. Tab keeps unsent attachments. The host removes the temporary image files after each pass and leaves them out of Git and subsequent chat history.

For humanoids, the standalone world provides `@zoo/humanoid` and Three.js SkeletonUtils. The host supplies editable drafts with a scratch copy of the [CC0 anatomy data](standalone/mannequin.md) and API notes in `.studio/rig.md`. Only the game's clothing, appearance, pose and animation code need to live in the world. Leave the actor's root named `Zookeeper` with a bone named `head` to enable the portrait and additional camera views.

The agent can request up to two visual previews per turn. Editing the keeper, a module that uses the humanoid kit or one of their dependencies triggers an initial preview automatically. The app renders the draft from spawn in a muted, temporary window with no native bridge. It sends the game view and available character views back to Codex for refinement. Humanoid views cover the full body, three-quarter portrait, back, front of the face and profile. Additional passes use Codex usage. Only the finished revision goes into Git. Check moving poses and controls separately.

In the Pinewater Lake example, press **G** to cycle through Wave, Salute, Present, Scout and Idle. The salute lasts two seconds. In Warehouse 01, press **G** for a wave or **Shift+G** for the same brief salute.

In Pinewater Lake and in the Ranger desktop playtest from world revision 12, press **B** to call a butterfly. Zookeeper waits until she stops moving, offers her finger and waves as it leaves. Running and working take priority.

In Ranger world revision 13, walk to the pier or choose **Travel → Dock**, then press **E** to board the red canoe. Use **W/S** to paddle forward or back, **A/D** to steer and **Shift** for speed. Look around independently with the mouse or arrow keys. **E** returns you to the pier from anywhere on the lake. Zookeeper waits on shore and **Tab** still opens chat. Travel and playtest actions that move the camera to a toy end the trip.

Open `build/bluewing/Bluewing.html` to scrub and orbit the dock, running leap and butterfly landing. The rendered film is in `build/bluewing/Bluewing.mp4`. To inspect the face, tail, joint positions or earlier designs, open `build/ranger/index.html` in a WebGL browser. The study includes a playable offline copy of the lake. The desktop app has the live agent and revision history.

## Browser preview

With the repository dependencies installed, run `npm run playground` and open [the local preview](http://127.0.0.1:5187/playground.html). This preview uses the classic command set. Live editing and project history are available on desktop. The preview needs WebGL 2 and runs independently of the CAD engine. Embedded browsers may block pointer lock. In that case, move near the left or right edge to keep turning while the cursor is inside the preview.

## Playing

1. To use Codex, install the [Codex CLI](https://developers.openai.com/codex/cli/) locally. Playground checks `codex login status` on startup and connects automatically if the CLI is signed in with ChatGPT. Open the connection menu in the toolbar and select **Sign in with ChatGPT** to start the CLI’s browser flow. If no browser opens, run `codex login` in a terminal, then reconnect. API key accounts are unsupported here.
2. Click the world and move your mouse to look around. Escape releases the mouse. Walk with WASD, hold Shift to run and press Space to jump. Choose **Travel** for either entrance, the dock or the clearing.
3. Click **Zookeeper** or press Tab to chat. Enter sends a message. Tab returns you to the world.
4. Set the power slider to 95% and select **My turn**. Ask “How could I beat your score?” Codex can see the measurements for the selected toy.
5. Aim the center dot at an object and click, or select it in **Objects** under the cube icon. **Undo last object** removes the most recent creation. Try “stay” and “follow me” to change how Zookeeper moves.

Use **Codex → Use local commands** in the toolbar to switch to the offline command parser for this session. Object selection and launches always work locally. Run `npm run playground:build` for an offline file at `build/playground/playground.html`.

## Inside Zoo Design Studio

Open **Play** with a writable local project and an active file for KCL work. The desktop version uses a window-scoped IPC bridge to the installed CLI. For web development only, set `ZOO_PLAYGROUND_CODEX=1` before starting Vite on loopback. The dedicated Playground dev server already enables its same-origin loopback endpoint. Production web builds have no CLI bridge.

Try “Generate KCL for a 50 mm bracket.” For KCL generation, import or export, review the proposed message and select **Send to Zoo**. This uses the current project's existing Zookeeper chat, account and project context. Follow progress there. Cancel to discard the request. The standalone player cannot send to Zoo. In a portal the confirmation identifies the parent ZDS project receiving the CAD request. The handoff does not automatically load geometry into the game.

## Data and execution

The character and simulations run in Three.js. The classic playtest tools have five predefined objects, eight colors and eight spots. Browser storage keeps those objects per project or preview. Local actions never edit KCL files.

The classic previews send up to four recent exchanges and a playtest summary to Codex. They use a read-only session with shell tools disabled. Project files, paths and credentials are excluded from that payload. The host validates a structured decision before running an action in the simulation.

The Plankton plugin contributes the project area and workspace. Hosted edits use the signed-in ZDS account and the same usage meter as project chat. Game tools work on a draft for the current game only. The project chat keeps its own connection and receives reviewed KCL requests through the active project's quick prompt service.

Run `npm run test:unit -- src/lib/playground src/preload.test.ts` for host, IPC, registration, navigation and simulation tests. The browser test in `e2e/playwright/playground.spec.ts` uses simulated Codex and Zoo responses.
