# Pinewater Lake game source

Space jumps on foot. Keep object launches on My turn or the test command. E boards or leaves the canoe at the dock. F picks up or sets down the rod and stand. Left click casts or reels. Right click cancels. live/fishing.ts draws the shared canoe and fishing HUD.

Site new portals at the treeline by default, facing the clearing. Check current trees, terrain and other gates for a clear approach and landing on both sides. Keep spawn, the clearing, pads, buildings, dock, paths and sightlines clear. Limit crossings to the opening and return players outside it.

This folder is the live game. The host compiles and saves each revision in Git. Work here directly. No installs, manual builds or Git commands are needed.

## Live editing

- For a new prop, game, control, animation or HUD, add a top-level module such as `live/kite.ts` exporting `function mount({ root, hud, camera, canvas, walls, signal, state })`. The runtime discovers each module in `live/` automatically. Use TS, TSX, JS or JSX. Keep shared helpers inside `live/lib/`. Keep imports between live content and core code separate. See `live/flock.ts` and `live/hearth.ts`.
- Add objects to your Three.js group `root`, UI to your div `hud`, and blockers to your `walls` array as `{minX,maxX,minZ,maxZ}` during mount. Give the group a descriptive name. Use `canvas.addEventListener('keydown', handler, {signal})` for input. Keep side effects inside mount. Optionally return `{tick(dt,time), dispose()}` for animation and cleanup. Times are seconds. Use `state` for plain data that should survive module replacement such as a score. Free additional resources on disposal.
- Import adjustable values from small JSON files. The runtime automatically shows Zookeeper their saved values. For large or procedural data you can override `root.userData.edits` with selected `{file,path,before}` hints. Each path is an array of object keys or zero-based array indices. For a data-only change use action `edit` and encode an array of `{file,path,before,after}` replacements as the command. Copy exact current values from the view. For additions, removals and code changes edit the files directly.
- Core systems can change too. For changes that require restarting the scene, the host keeps the current view visible until the replacement has drawn. Preserve `game.live`, `view`, `syncView`, `attach` and `ready`. Keep collision updates and shadows consistent.

## Core systems

- game.ts is the entry point. Leave the attach and ready calls intact. The scene runs in a fresh browser frame with WebGL2, no Node or network. All code here is editable. Use TypeScript, JS, TSX, JSX, CSS and JSON with relative imports. Use the built-in three, react, react-dom/client, three/examples/jsm/geometries/RoundedBoxGeometry.js and three/examples/jsm/utils/BufferGeometryUtils.js libraries. No other packages or remote assets. Generate original geometry, sprites, sound effects, textures and systems locally.
- scene.ts owns the THREE.Scene, camera, controls, collisions and animation loop. Y is up. Coordinates are in meters. The scene renders the live modules before the lake reflection and the main view.
- For tree placement, edit only stands.json so the active game can move trees, shade and collisions immediately. Each row is [x,z,height,kind] in metres. Kind is 0 for a pine or 1 for a hardwood. The player view includes trees.nearby with zero-based row indices and offsets in metres to the right and ahead. The signed pathEdge is the distance from trunk centre to the nearest trail edge. Negative means on the trail. Check trees.pathObstructions for trees within 1.05 m of a trail edge and proposed alternative rows. Use only the relevant suggestions. Preserve unrelated rows and avoid moving a tree onto another path, building, actor or the portal.
- grove.ts connects the stand positions in stands.json, forest.ts, field.ts, alpine.ts, pier.ts, bank.ts, lake.ts, understory.ts and homestead.ts. The KCL Workshop sign is in lodge.ts and the live model is in workshop.ts. canoe.ts owns the paddleable red canoe beside the pier at (-16,0,8.35). Put new systems in their own files. Modify the actual existing code when asked to improve something. buildings.ts makes the house and KCL Workshop. Keep Workshop as the travel ID. world.ts owns walking area and destinations. keeper.ts animates Zookeeper. lookControls.ts handles mouse look, keyboard and chat. Keep Tab for the player’s chat and Escape for mouse release.
- game.css and #hud are yours. Create arbitrary UI via DOM, React, CSS and canvas. #hud initially passes through pointer events, set pointer-events:auto on interactive widgets. In standalone Play, interface.css styles the outer chat, toolbar, menus and overlays; use the data attributes described in that file. The separate host retains chat, history, recovery and sign-in.
- workbench.ts, requests.ts and toys.ts implement classic playtest toys. Saved local toy selections live separately from versioned game source.
- Commands for local tests may be used if available. Don't install dependencies or leave scratch files. Review your changes for syntax, missing imports and gameplay. The browser runs the world after you finish. Do not claim to have observed results you cannot see.

## Zookeeper

The shared `@zoo/keeper` module supplies Zookeeper's face, skeleton, poses and clothing, based on CC0 MakeHuman community MPFB assets. This hub's `keeper.ts` selects `'ranger'`. Choose `'workwear'` there to try the factory uniform here. Keep attachments local and call `keeper.dispose()` when the scene closes. Preserve the named root, head and gesture interface for portraits and the butterfly.

G cycles through Wave, Salute, Present, Scout and Idle. Zookeeper relaxes after a two-second salute. Press G again for Present. Follow and bench animations have priority. The tail matches each pose.
B calls a blue butterfly once Zookeeper comes to rest. The eight-second encounter uses her left index finger as the perch. G, travel and work interrupt it. See encounter.ts for the gaze and arm reach and bluewing.ts for the wing rig.

## On the water
Press E on the pier by the red canoe to board. W and S paddle, A and D steer, Shift speeds up, and E returns to the pier. Mouse and arrow keys look around independently. The keeper waits by the dock when following. Keep the route out across the lake clear and restore the canoe pose from the view when hot reloading. Travel or focusing a new toy ends the trip.



Each portal opens a separate Play project. The files under `portals/moonvale/` seed the 2D project on first entry. To edit the running destination, enter it and use its own chat. Each project has independent Git history. Pass a safe landing pose into `playground.portal(slug, pose)` at a crossing and call `playground.exitPortal()` from the destination to return.

Pocket Rally is the red race gate by the southeast treeline (10.25, 14.85) facing the lake. live/rallyGate.ts owns its artwork, posts and crossing. portals/pocket-rally/ seeds Max’s game on first visit. B or the Pinewater Lake button returns you to the grass in front of the gate.

In the KCL Workshop focus on one project at a time. The desktop host watches the chosen KCL project and sends the latest engine mesh to scene.ts via setWorkshopGeometry. Keep that hook and setWorkshop intact. workshop.ts fits the model to the cutting mat at 2.5 scene units per metre and scales large models down to fit. bench.ts prints the same geometry and dimensions on the wall. Approach the workbench and press E or click the mat to open the action wheel. Scroll or use the arrow keys, then press E or Enter to select. Inspect enables drag to orbit. E reopens the wheel. Escape returns to the workshop. Adapt the mounted tools in workshopTools.ts and the soldering station in solderingIron.ts to the selected project. Reuse the bench, vise and pegboard in workshopInterior.ts. Edit the shelving in workshopStorage.ts and the lighting and surface textures in workshopSurfaces.ts. Keep collision boundaries in buildings.ts aligned with the furniture. The host opens the original project in Design.

The workbench action wheel belongs to this game. Edit `benchWheel.ts` for the SVG, labels and input, or `benchWheel.css` for the finish and layout. Use the same paths for the visible sectors and hit areas. The `setBenchMenu` hook in `game.ts` receives the title, busy state, issue and project picker availability. A null menu closes the wheel. Call `benchAction` with `inspect`, `open`, `choose` or `close` directly during a click or confirmation keypress. Play handles local files and Design tabs. Keep Tab available for Zookeeper.
