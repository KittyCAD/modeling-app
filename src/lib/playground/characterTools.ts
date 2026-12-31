import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import model from '@src/lib/playground/standalone/mannequin.json'

const guide = `Zookeeper in a Play hub
import { createKeeper } from '@zoo/keeper'
const keeper = createKeeper(scene, 'ranger') // or 'workwear' for the factory
Each call adds Zookeeper to this scene. Use one per hub. Her rig, face, hair, clothing and gestures come from Play. Keep outfit selection, local attachments and navigation in keeper.ts. Respect existing custom characters. Do not duplicate her body or change other projects.
Set keeper.root.position.x and .z, keeping root Y at zero. Each frame call keeper.animate(elapsedSeconds, dtSeconds, targetVector3, moving, working, floorHeight, gesture). Gestures are 'idle', 'wave', 'salute', 'present' and 'scout'. Switch from 'salute' back to 'idle' after two seconds. For scene props use keeper.h.anchor(boneName). Keep her head bone and root name intact. After a rendered frame with keeper.materialReady() call playground.ready() once. Remove your own props and call keeper.dispose() in close(). Use playground.chat(true) to open chat from mouse look.

Rig kit for other human avatars (optional)
This is a built-in module, available even if the game's older README omits it.
import { createHuman } from '@zoo/humanoid'
const h = createHuman() // synchronous. Add h.root (THREE.Group) to your group. Starts with skeleton only.
const shirt = h.surface('garment', fabricMaterial, {
  pick: (p,a,b,c) => p.y > 0.93 ? 0 : -1,
  edit: (p,n,i) => {p.addScaledVector(n,0.007)}
})
- h.surface(kind: 'body'|'garment', material: THREE.Material|THREE.Material[], options?: {pick?, edit?}) builds, binds and adds a THREE.SkinnedMesh under h.root. pick(centroid: Vector3, a,b,c: vertex indices) on ORIGINAL rest coords returns a material index, -1 to omit this triangle. edit(p:Vector3, normal:Vector3, vertexIndex) mutates each position in place in meters. Full vertex arrays retained in original order. You can add vertex colors, morph targets or painted textures. Geometry has positions, normals, uv, indices, skinIndex and skinWeight. Both meshes share h.skeleton. The garment is an A-pose clothing helper (neck to hands and feet), needs cut, volume, styling and materials. Cull covered underlying body triangles with pick, including feet inside boots. Keep characters dressed.
- h.bones[name] is a THREE.Bone. Rest axes unrotated, +Y up, +Z facing player, +X character's left. h.pivots[name] is its Vector3 absolute rest point. h.anchor(name) returns a new group parented to this bone, offset to let you model rigid props in absolute bind-pose meters. Add attachments BEFORE animating the bones. h.marks.eyeL etc are Vector3 in absolute rest meters. Geometry is at floor to 1.70m tall. Rotate upper arms inward and relax elbows, knees and stance from A-pose for natural idle. Counter-rotate feet. Animate joints around anatomical pivots with continuous eased transitions. Three SkeletonUtils is also available via three/examples/jsm/utils/SkeletonUtils.js.
- The body has separate fingers, sculpted lips and empty eye sockets. Fit the sclera to eyeL/R (approx radii .0156,.0154,.0168 m), irises, pupils, catchlights, lids and brows. Use blink morphs. Anchor lip pigment to the mesh's lip rings via UVs or vertex colors before posing. Smile shapes should lift adjoining cheeks. Recompute changed normals. Check the face straight on, in profile and at three-quarter angles. Verify accessories contact the wearer, including behind badges and where ears pass through hats.
- Give the figure a balanced stance with relaxed elbows, curved fingers, and weight over a planted foot. Check hands against hips, clothes and bags through gestures. Tail silhouettes should change with mood and gait, rooted at the pelvis.
- Inspect .studio/mannequin.json with a SMALL script (do not print the whole file). It is reference data for the runtime module, NOT for import. Object fields: bones [{name,parent,p}], marks, body and garment. Each surface has flat arrays p (xyz), n (xyz /127), uv (/65535), i (triangle indices), j (4 bone IDs per vertex), w (4 weights /255). Divide raw file positions including pivots and marks by 10000 for meters. Use these numerical landmarks to fit your work. h.surface and h.pivots already use meters. No dependencies to install. This hidden folder is excluded from published games.
`
export async function provideCharacterTools(cwd: string) {
  const dir = join(cwd, '.studio')
  await mkdir(dir)
  await writeFile(join(dir, 'mannequin.json'), JSON.stringify(model))
  await writeFile(join(dir, 'rig.md'), guide)
}
