# Implicit editor demo

## Click-through gallery

Use sibling checkouts of `modeling-app` on `kurt-implicit-mesh-benchmark` and `engine` on `spike/implicit-hybrid`.
For all 32 demos, also check out `KittyCAD/kcl-corpus` alongside them
(tested at `77edb66c782851f64fd8889bb3a711de3f391d5f`). Without it, six
extra models including the tractor are skipped.

Follow Engine's README for your platform and build with
`cargo build --release --bin engine-api`. Load the local SDK and license
environment. From Engine run

```sh
ZOO_ENV=Development target/release/engine-api server --geometry-only \
  --public-address 127.0.0.1:18289 --metrics-address 127.0.0.1:18290
```

Install app dependencies and build both Wasm packages per CONTRIBUTING.md.
In a second terminal at the modeling-app root run

```sh
node tools/implicit-preview/serve-gallery.mjs
```

Expect 85 KCL files including imported parts. In one Chrome tab in a fresh
profile, open http://127.0.0.1:15289/demo. The engine accepts one connected
editor at a time. The gallery launcher uses browser-local project storage,
enables implicit execution, builds progressive meshes and sets demo camera angles.
Revisiting /demo adds missing files and preserves existing files and settings.
Edits live in that browser profile on that origin. Export a copy before
clearing site data. Cloud services and ZooKeeper are outside this demo.

Start with the ball bearing in main.kcl, then open 03 Tractor/01-tractor.kcl
for a visual example. Open 08 Fillets/11-skew-cylinders.kcl for the rolling-ball example.
Open 09 Heart/01-artificial-heart.kcl for the full assembly. Allow the
32 and 64 cell previews to refine before inspecting the vessel walls.
Thin tubes use a wall-based minimum in every pass. The third pass targets
those tubes (up to 256 cells) and translucent parts
(up to 128). The wheel retains its 256 cell pass for large parts.
The mesh gallery is for visual review. Use the separate editor setup
below for picking and section tests.
The numbered walkthrough below uses separate test ports.

Start the [local services](#local-services) first. Run the browser checks one at a time from the modeling-app checkout, using fresh output directories. Set `CHROME_BIN` to your Chrome executable if needed.

Check that a face or body selects before starting the recording. In the
first chamfer launch the preview appeared but the selection GLB did not
install. A fresh browser launch on the same services passed the full flow.

## 1. Sketch and extrude on the generated chamfer

Open [the starting KCL](chamfer-before.kcl). The block has a tagged
vertical bevel. Orbit toward its upper-right corner, looking along the
diagonal toward the bevel. Click the broad flat chamfer away from its
edges. Right-click the selection and choose **Start sketch on selection**.
In the sketch, draw a small rectangle near the middle of the chamfer,
well inside both edges. Exit the sketch. Choose **Extrude**, click inside
the rectangle, enter **3 mm**, and submit. Orbit with the original bevel
and the new boss visible.

The source should contain `sketch(on = faceOf(bevel, face = bevelFace))`
and an extrusion of the newly selected profile. Check that the new
viewport is current before clicking the new boss end cap.

Run the chamfer replay from modeling-app.

```sh
ZDS_URL=http://127.0.0.1:15274 \
EDITOR_ENGINE_WS=ws://127.0.0.1:18174/ws/modeling/commands \
EDITOR_CHAMFER_INTERACTION=author \
EDITOR_FIXTURE=tools/implicit-preview/chamfer-before.kcl \
node tools/implicit-preview/select-editor.mjs \
  target/implicit-demo-chamfer
```

## 2. Select the wheel and edit one body

Open the unchanged six-file **Car Wheel Assembly** shipped in
`modeling-app/public/kcl-samples/car-wheel-assembly`. The assembly opens
with 51 live field bodies. From the rear, switch the selection filter to
**Faces** and click the outer annular band of the brake rotor. Click
through the bore to clear the rear cap. From the front the other wheel
members occlude that cap.

For a full-assembly source change, edit `nVentBosses` from 36 to 30 in
`parameters.kcl`. The assembly regenerates with 45 bodies.

For the geometry edit, start with a fresh 51-body wheel. Switch to
**Bodies** and click the tire sidewall. Open **Translate**, enter **100**
for X and **0** for Y and Z, then submit the review for `carTire`.
The editor adds `translate(carTire, x = 100mm, global = true)`. Pick the
moved sidewall and click its vacated location to clear selection. A
generated lug instance is an optional refusal control. Pick the copy
and confirm Translate is unavailable there.

For the material edit, pick the tire and open **Appearance**. Choose a
green color and submit the review. The editor creates
`appearance(carTire, color = "#00ff00")` and changes the tire material.

The selection coverage is specific. The wheel exposes proven annular
entry caps and independent body picks. Sketch tools require current
selector topology. Commands whose source target is an ambiguous copy
or a multi-body import remain unavailable on the field-only assembly.

The geometry replay uses the same Engine on a second development origin.
Start `node tools/implicit-preview/serve-desktop-timing.mjs 15276 18174 implicit`,
then run the following from modeling-app.

```sh
ZDS_URL=http://127.0.0.1:15276 \
EDITOR_ENGINE_WS=ws://127.0.0.1:18174/ws/modeling/commands \
EDITOR_PROJECT_DIR="$PWD/public/kcl-samples/car-wheel-assembly" \
EDITOR_EXPECTED_BODIES=51 EDITOR_WHEEL_INTERACTION=1 \
EDITOR_WHEEL_PICKER=field EDITOR_WHEEL_TRANSLATE=1 \
node tools/implicit-preview/editor-assembly.mjs \
  car-wheel-assembly target/implicit-demo-wheel
```

## Local services

Start the rebuilt `engine/target/release/engine-api` from the Engine
checkout with your local SDK environment and these flags.

```sh
target/release/engine-api server --geometry-only \
  --public-address 127.0.0.1:18174 --metrics-address 127.0.0.1:18175
```

Keep the Engine process running through both command review and
submission. If the scene disconnected, restart the local server and
reopen the project before preparing the edit.

From modeling-app, run the development service.

```sh
node tools/implicit-preview/serve-desktop-timing.mjs 15274 18174 implicit
```
