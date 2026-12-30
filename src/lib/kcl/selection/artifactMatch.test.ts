import { describe, expect, it } from 'vitest'
import type { Artifact, ArtifactGraph } from '@src/lang/wasm'
import { sketchArtifactId } from '@src/lib/kcl/selection/artifactMatch'

function plane(id: string, moduleId = 0): Artifact {
  return {
    type: 'plane',
    id,
    pathIds: [],
    codeRef: {
      range: [10, 40, moduleId],
      pathToNode: [],
      nodePath: { steps: [] },
    },
  }
}

describe('sketchArtifactId', () => {
  const original: ArtifactGraph = new Map([['selected', plane('selected')]])

  it('keeps a surviving ID even when two planes share a source range', () => {
    const fork = new Map(original)
    fork.set('copy', plane('copy'))
    expect(sketchArtifactId('selected', original, fork)).toBe('selected')
  })

  it('uses the only matching plane in the original module when IDs change', () => {
    const fork: ArtifactGraph = new Map([['import', plane('import', 1)]])
    expect(sketchArtifactId('selected', original, fork)).toBeUndefined()
    fork.set('new', plane('new'))
    expect(sketchArtifactId('selected', original, fork)).toBe('new')
  })

  it('refuses to choose among three indistinguishable planes', () => {
    const fork: ArtifactGraph = new Map(
      ['a', 'b', 'c'].map((id) => [id, plane(id)])
    )
    expect(sketchArtifactId('selected', original, fork)).toBeUndefined()
  })
})
