# Work instructions

The preview adds a Plankton plugin under **Settings → Plugins → Work instructions**. Use **Instructions** in the app header or the Work instructions command. Home offers a labeled example. Opening the workspace on a KCL project uses the visible solids from the active file in Modeling.

## Prepare a guide

1. Execute a KCL assembly with separately named solids. Use the parts button to inspect their dimensions in millimeters.
2. Step through the draft. Orbit the view, choose **Explode** or **Motion**, or click a part in the 3D view to edit its placement. **Ghost** includes upcoming parts.
3. Set a title and revision. Reorder the steps and edit the approach direction, operation, tooling, time and acceptance check. Add inspection steps as needed.
4. **Save plan** downloads editable JSON. **Open plan** checks the part identities and flags geometry changes. The in-memory draft belongs to the current project session. Save a copy before closing the project or switching devices.
5. **Operator view** tracks checks during this run. Editing the plan clears the checks. **Export guide** creates an illustrated HTML document for offline review and browser printing. Neither action records a sign-off in cloud storage.

## Review boundaries

The initial sequence sorts by elevation and footprint. It checks a straight approach along one of the six world axes, using a swept bounding box and projected triangle intersections. If a model exceeds the detailed check budget, the planner marks possible interference from bounding boxes. These are tessellated parts. Review fits, tooling, clearances, instructions and inspection criteria before releasing a plan. Fastener torque, tolerances, materials and safe procedures need the applicable engineering specifications.

Models are limited to 128 bodies and 48 MiB of exported meshes. Name solids individually for stable identity across executions. Generated labels for unnamed bodies depend on scene order. The editor works with up to 256 steps. Empty scenes, unsupported exports, stale executions and invalid plan files never trigger substitution of an example.
