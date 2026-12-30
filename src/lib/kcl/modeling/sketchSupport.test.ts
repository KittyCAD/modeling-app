import { expect, it } from 'vitest'
import type { Artifact, ArtifactGraph } from '@src/lang/wasm'
import { forkSketchSupport } from '@src/lib/kcl/modeling/sketchLifecycle'

it.each(['plane', 'compositeSolid'] as const)(
  'finds the selected %s after sketch entry switches the live graph',
  async (type) => {
    function graph(id: string): ArtifactGraph {
      const codeRef = {
        range: [10, 40, 0] satisfies [number, number, number],
        pathToNode: [],
        nodePath: { steps: [] },
      }
      const artifact: Artifact =
        type === 'plane'
          ? { type, id, codeRef, pathIds: [] }
          : {
              type,
              id,
              codeRef,
              consumed: false,
              subType: 'union',
              solidIds: [],
              toolIds: [],
            }
      return new Map([[id, artifact]])
    }
    const view = { artifactGraph: graph('shared') }
    const rust = {
      async forkForSketch() {
        view.artifactGraph = graph('private')
        return view
      },
    }
    expect(await forkSketchSupport(view, rust, 'shared')).toBe('private')
  }
)
