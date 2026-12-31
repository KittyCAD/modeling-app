# Warehouse 01

One metre in Play is one metre in Design. The hub owns `main.kcl` and each bay has a separate `projects/<station>/main.kcl`. Keep them outside the Play history. Treat every floor envelope as a simulation reservation with unknown loads.

## First shift

- T opens or closes Zookeeper’s tour. Press G for a wave or Shift+G for a two-second salute. F asks her to wait or follow. Tab opens chat. Try the local commands `wave`, `salute`, `stay` or `follow`. The shared `@zoo/keeper` library supplies the same Zookeeper as Pinewater. `keeper.ts` chooses workwear. `shiftGuide.ts` handles this floor’s movement and gestures.
- Use WASD to walk, Shift to run, arrow keys or the mouse to look and Escape to release the pointer. P opens the floor plan. Select the office, P01 packaging or a project bay to walk there. Travel also reaches the visitor entrance and truck court.
- E opens a station project or the main building at the overseer’s desk. Only the host resolves projects. Changing a project link does not place a model. I inspects the CAD member at the crosshair. In Foundations, point to inspect, drag to pan and scroll to zoom.

## Work droids

Choose **Travel → Work droids** to visit a courier on the job. Three couriers move orange totes from M01 through A01 and P01 to the last shipping dock. They run automatically in Walk mode. A droid with amber eyes is waiting for stock, a free table or someone to step aside. A green light on a table means the tote is ready for pickup.

The crew and tables belong to the Play scene. They leave the KCL models and project contents alone. The line starts a fresh shift on reload.

## DFM portals

Choose **Travel → DFM portals** or walk east past manufacturing. The guide poster is beside Portal 1. The three portals start unlinked, so walking through a frame keeps you in Warehouse 01.

Stand inside a portal’s floor markings or press P and select its ID. Press E to manage that portal. Save an empty name to restore the default. Personal names take precedence on this device. To change the names in the CAD drawing, edit `portalLabels` in the building’s KCL and rebuild.

In the desktop app, choose **Link project**, select a different writable local Zoo project folder and press **Save**. Walk through and choose **Open project** to open its Play world or, for a CAD-only project, its `main.kcl` in Design. Switch back to the warehouse tab to return. **Change** and **Unlink** affect only the link on this device. Unlinking restores any built-in destination. The game sees the link status only. Keep local paths out of the game source.

### Ask Zookeeper for a portal

To link another Play project in the same parent folder, try “Name Portal 1 Lake and link it to the existing Pinewater Lake project.” Set the gate’s `label` and `project` in `portals.json`. Use just the exact folder name, never a path. Leave out `destination`. The desktop app checks the project when you choose **Open project**. A personal folder selection overrides this link.

Press **Tab** and try “Add a fourth portal called Welding” or “Make a welding practice world and link it to T02.” Find the new gate on the floor plan. Walk through a linked frame to enter and use Back to return.

In the Play draft, edit `portals.json`. T01–T03 are permanent. A new lowercase key such as `"t04": {"label":"Welding"}` adds a frame in the free strip north of manufacturing. Choose the next unused ID up to `portalCapacity` in the player view. The default hall fits T01–T06. The game places extra frames automatically, one per interior 12 m span from east to west. Shrinking the hall hides any extra frames beyond capacity and keeps their settings.

To link a new world, use a unique entry such as `"t04": {"label":"Welding","destination":"welding"}` and create `portals/welding/game.ts` in the same draft. Use a lowercase slug distinct from station IDs. Call `window.playground.ready()` after drawing and provide a control that calls `window.playground.exitPortal()`. Each first visit seeds a separate project. Enter it to edit its game after that. Omit `destination` to leave a frame unlinked. Keep extra frames and links out of the generated layout and CAD files.

## Change the layout

Edit `manufacturingCount`, `assemblyCount` and `deliveryCount` near the top of the building’s KCL. Use integers from 1 to 8. Save the source. From the Zoo Play checkout run `node scripts/warehouse.mjs rebuild "<project path>"`, then Reload in Play. It creates missing station files, preserves existing files and adds a versioned design set under `design/`. Remove any placed equipment from a retiring bay with `node scripts/warehouse.mjs clear "<project path>" m03` using that bay’s ID. The office and packing bench remain even at minimum capacity.

`building.json` and `layout.json` are generated from that source. Keep CAD changes in Design. Each member has centre X, Y, Z and local width, depth, height in metres, then rotations in degrees. X runs east, Y north and Z up from the southwest floor grid. Render centres as (X, Z, −Y).

`site.ts` builds instanced geometry, obstacles and travel targets. `markings.ts` draws wayfinding and furnishings. `environment.ts` owns lights, materials, services and grounds. `game.ts` owns controls, rendering, inspections, the tour and state transfer. Release scene resources and the keeper in `close()`. The host owns chat, navigation and history.
