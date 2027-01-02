import { Group, Object3D, Scene } from 'three'
import { describe, expect, it } from 'vitest'

import { indexSketchObjects } from '@src/machines/sketchSolve/sceneGraphUtils'

function namedGroup(name: string) {
  const group = new Group()
  group.name = name
  return group
}

describe('indexSketchObjects', () => {
  it('matches the first descendant in each search scope, including non-groups', () => {
    const scene = new Scene()
    const outside = new Object3D()
    outside.name = '1'
    const sketch = new Group()
    const direct = namedGroup('2')
    const nested = namedGroup('1')
    direct.add(nested)
    sketch.add(direct, namedGroup('1'))
    scene.add(outside, sketch)

    expect(indexSketchObjects(scene).get('1')).toBe(outside)
    const index = indexSketchObjects(sketch)
    expect(index.get('1')).toBe(nested)
    expect(index.get('2')).toBe(direct)
    expect(index.get('3')).toBeUndefined()
  })

  it('indexes after invalidation and picks up groups appended during the pass', () => {
    const scene = new Scene()
    const sketch = new Group()
    scene.add(sketch, namedGroup('3'))
    sketch.add(namedGroup('1'))
    sketch.clear()
    const index = indexSketchObjects(scene)
    expect(index.get('1')).toBeUndefined()

    const replacement = namedGroup('1')
    const nested = namedGroup('3')
    replacement.add(nested)
    sketch.add(replacement)
    index.add(replacement)
    expect(index.get('1')).toBe(replacement)
    expect(index.get('3')).toBe(nested)
  })
})
