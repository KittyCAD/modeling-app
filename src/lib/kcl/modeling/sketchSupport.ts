import type { ArtifactGraph, ArtifactId } from '@src/lang/wasm'
import { sketchArtifactId } from '@src/lib/kcl/selection/artifactMatch'

type SketchGraph = { readonly artifactGraph: ArtifactGraph }

/** Forking switches the view's live graph before the promise resolves.
 * Keep the graph that supplied the pick so its old ID can still be resolved. */
export async function forkSketchSupport(
  view: SketchGraph,
  rust: {
    forkForSketch?: () => Promise<SketchGraph | undefined>
  },
  id: ArtifactId | undefined
) {
  const original = view.artifactGraph
  const fork = await rust.forkForSketch?.()
  return fork && id ? sketchArtifactId(id, original, fork.artifactGraph) : id
}
