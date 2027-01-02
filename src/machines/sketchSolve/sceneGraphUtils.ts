import type { ApiObject } from '@rust/kcl-lib/bindings/FrontendApi'
import type { Object3D } from 'three'

/**
 * Returns only the objects that belong to the active sketch while preserving
 * their original ids as array indices.
 *
 * This intentionally returns a sparse array, because many sketch-solve helpers
 * rely on `objects[id]` lookups for linked points and owners.
 */
export function getCurrentSketchObjectsById(
  objects: Array<ApiObject>,
  sketchId: number
): Array<ApiObject> {
  const currentSketchObjects: Array<ApiObject> = []
  let isInCurrentSketch = false

  objects.forEach((obj, index) => {
    if (obj.kind.type === 'Sketch') {
      if (obj.id === sketchId) {
        isInCurrentSketch = true
      } else if (isInCurrentSketch && obj.id > sketchId) {
        isInCurrentSketch = false
      }
    }

    if (isInCurrentSketch) {
      currentSketchObjects[index] = obj
    }
  })

  return currentSketchObjects
}

// Build after invalidation. Three searches depth-first and even a non-group
// with the same name can hide a later group.
export function indexSketchObjects(root: Object3D) {
  const byName = new Map<string, Object3D>()
  root.traverse((object) => {
    if (object.name && !byName.has(object.name)) {
      byName.set(object.name, object)
    }
  })

  return {
    get: (name: string) => byName.get(name),
    add(subtree: Object3D) {
      subtree.traverse((object) => {
        const { name } = object
        if (!name || Number.isNaN(Number(name))) return
        // A new sketch child can precede a matching object elsewhere in the scene.
        byName.set(
          name,
          byName.has(name) ? (root.getObjectByName(name) ?? object) : object
        )
      })
    },
  }
}
