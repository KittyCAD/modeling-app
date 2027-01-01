# Work instructions

The preview adds a Plankton plugin under **Settings → Plugins → Work instructions**. Use **Instructions** in the app header or the Work instructions command. Home offers a labeled example. Opening the workspace on a KCL project uses the visible solids from the active file in Modeling.

## Replay one operation

**Instructions** on Home opens the 23-part bolted ball valve at the last of 14 operations. Four nuts approach four through-bolts together. Use **Play motion** if the system requests reduced motion. Pause or drag the timeline to inspect the fit. Drag in the canvas to change the view, use **Orbit** to switch between a rotating and fixed camera, or double-click to reset.

* Choose a step on the left. **Edit motion** changes its text, tool, acceptance check, approach and travel. The motion controls also let you change both colors and select earlier **Mating parts**.
* For your own model, select a placement in the plan and choose **Operation**. Use **Move together** to group consecutive placements. A group ends before an inspection or another motion. Select **This part only** to split a group.
* The group uses the first placement's instruction, axis and travel for the replay. An explicit edit to its direction or distance applies to all grouped placements. **Edit plan** keeps each part separate for reordering, clearance checks and the operator guide. Reordering or removing parts can dissolve a group. **Save plan** retains the group and its colors.
* **Export GIF** records a 7.2-second, 90-frame loop at 848 × 476. **Export MP4** renders 180 frames at 1696 × 952 with a supported AVC encoder. Both export the 3D view with the current camera and Studio theme at normal speed. App panels remain outside the exported view.
* **Save KCL** downloads the editable example. Open it as a project in Studio to show the operation alongside the actual Modeling view, Feature Tree and Zookeeper. **Blueprint valve** switches to the 12-part example for drawings and the longer walkthrough.

## Prepare a guide

1. Execute a KCL assembly with separately named solids. Use the parts button to inspect their dimensions in millimeters.
2. Step through the draft. Orbit the view, choose **Explode** or **Motion**, or click a part in the 3D view to edit its placement. **Ghost** includes upcoming parts.
3. Set a title and revision. Reorder the steps and edit the approach direction, operation, tooling, time and acceptance check. Add inspection steps as needed.
4. **Save plan** downloads editable JSON. **Open plan** checks part identities and flags geometry changes. The current model supplies the displayed dimensions. Review written instructions and tooling after a change. Studio preserves manual text and flags conflicting sizes in older generated setup instructions. The in-memory draft belongs to the current project session. Save a copy before closing the project or switching devices.
5. **Operator view** tracks checks during this run. Editing the plan clears the checks. **Export guide** creates an illustrated HTML document for offline review and browser printing. Once other parts are in place, each page shows the selected part in blue through the assembly and separately at a larger scale. Each view fits independently. Use the dimensions in the heading for measurements. Neither action records a sign-off in cloud storage.

## Animate the assembly

**Animation** renders the same geometry as the plan. Choose **Draw** for a four-second blueprint with a progressive reveal and part callouts. **Explode** separates and reunites the parts. **Assemble** inserts them in placement order. The numbered callouts follow placements, excluding inspection steps. Each camera is orthographic. Drag to orbit and double-click for the initial view.

Use **Edit motion** to adjust an individual direction or travel in millimeters. A travel of zero holds a part still. **Auto** restores estimated travel. A change of direction also changes that placement in the plan. Return to **Edit plan** and save to retain your edits. Spacing, camera, playback speed and display style are temporary viewing choices.

**Save PNG** captures the current frame. **Export GIF** creates a looping animation in the browser. The normal-speed Draw mode outputs 1922 × 1042 and uses a two-second hold at the end. Dense assemblies can obscure or crowd callouts. Change the view and spacing, adjust individual travels or hide some solids in the model.

Both examples use simplified geometry for training. In a project, **Ball valve example** opens the 12-part valve and **Bolted valve** opens the 23-part valve. **Save KCL** downloads an editable design to open in Studio. **Back to design** returns to the current file.

## Present a walkthrough

Choose **Walkthrough** in a project to review the assembly alongside Modeling, the Feature Tree and Zookeeper. Resize the Studio panes as needed. Use **Full screen** to expand the review or **Dock in workspace** to bring it back with the selection intact. The example from Home starts in full screen. Select components together, isolate them or see them through the housing in **X-ray**. Drag the separation slider to inspect the exploded assembly. Orbit and zoom to check the part interfaces.

Open **Steps**, select a placement, then choose **Motion** to edit its direction and path length. Replay the insertion to review the change. **Play sequence** shows the overview, separation and individual placements in plan order. The 12-part valve has a 58-second sequence, including a quarter-turn of the handle, nut, stem and ball. This illustrates motion. It does not simulate flow or certify the mechanism.

**Export MP4** uses browser WebCodecs with AVC support. **Export GIF** also works without a video encoder. Both render the full sequence from the current plan at normal speed with automatic camera framing and the Studio theme active at export time. The exported animation contains the assembly and captions. Use a screen recording to include the surrounding Studio interface. Temporary selection, manual views and playback speed affect only the interactive review. Export is limited to three minutes per sequence. Use **Save plan** in the editor to retain placement edits.

## Review boundaries

The initial sequence sorts by elevation and footprint. It checks a straight approach along one of the six world axes, using a swept bounding box and projected triangle intersections. If a model exceeds the detailed check budget, the planner marks possible interference from bounding boxes. These are tessellated parts. Review fits, tooling, clearances, instructions and inspection criteria before releasing a plan. Fastener torque, tolerances, materials and safe procedures need the applicable engineering specifications.

Models are limited to 128 bodies and 48 MiB of exported meshes. Name solids individually for stable identity across executions. Generated labels for unnamed bodies depend on scene order. The editor works with up to 256 steps. Empty scenes, unsupported exports, stale executions and invalid plan files never trigger substitution of an example.
