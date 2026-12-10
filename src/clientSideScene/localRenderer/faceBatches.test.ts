import {
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  MeshBasicMaterial,
} from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildDrawnFaces,
  disposeDrawnFaces,
  FACE_INDEX_ATTRIBUTE,
} from '@src/clientSideScene/localRenderer/faceBatches'

// Stored as the engine exports faces: positions and normals interleaved.
function face(
  material: MeshBasicMaterial,
  positions = [0, 0, 0, 1, 0, 0, 0, 1, 0],
  normals = [0, 0, 1, 0, 0, 1, 0, 0, 1]
) {
  const vertices = Array.from({ length: positions.length / 3 }, (_, i) => [
    ...positions.slice(i * 3, i * 3 + 3),
    ...normals.slice(i * 3, i * 3 + 3),
  ]).flat()
  const buffer = new InterleavedBuffer(new Float32Array(vertices), 6)
  const geometry = new BufferGeometry()
  geometry.setAttribute(
    'position',
    new InterleavedBufferAttribute(buffer, 3, 0)
  )
  geometry.setAttribute('normal', new InterleavedBufferAttribute(buffer, 3, 3))
  return new Mesh(geometry, material)
}

function values(mesh: Mesh, name: string) {
  const attribute = mesh.geometry.getAttribute(name)
  return Array.from({ length: attribute.count * attribute.itemSize }, (_, i) =>
    attribute.getComponent(
      Math.floor(i / attribute.itemSize),
      i % attribute.itemSize
    )
  )
}

describe('buildDrawnFaces', () => {
  // Faces with other attributes are warned about.
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => vi.restoreAllMocks())

  it('merges the faces that share a material, keeping each face index', () => {
    const red = new MeshBasicMaterial()
    const blue = new MeshBasicMaterial()
    const faces = [
      face(red, [0, 0, 0, 1, 0, 0, 0, 1, 0]),
      face(blue),
      face(red, [2, 0, 0, 3, 0, 0, 2, 1, 0], [0, 1, 0, 0, 1, 0, 0, 1, 0]),
    ]

    const drawn = buildDrawnFaces(faces)

    expect(drawn.faces).toBe(faces)
    expect(drawn.unbatched).toEqual([])
    expect(drawn.batches.map((batch) => batch.material)).toEqual([red, blue])
    const [redBatch, blueBatch] = drawn.batches
    expect(values(redBatch, 'position')).toEqual([
      0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0, 0, 3, 0, 0, 2, 1, 0,
    ])
    expect(values(redBatch, 'normal')).toEqual([
      0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1, 0,
    ])
    expect(values(redBatch, FACE_INDEX_ATTRIBUTE)).toEqual([0, 0, 0, 2, 2, 2])
    expect(values(blueBatch, FACE_INDEX_ATTRIBUTE)).toEqual([1, 1, 1])
    expect(drawn.objects).toEqual(drawn.batches)
    expect(console.warn).not.toHaveBeenCalled()
  })

  it('draws faces stored other than as exported on their own', () => {
    const material = new MeshBasicMaterial()
    const moved = face(material)
    moved.matrixWorld.makeTranslation(10, 0, 0)
    const indexed = face(material)
    indexed.geometry.setIndex([0, 1, 2])
    const notInterleaved = new Mesh(new BufferGeometry(), material)
    notInterleaved.geometry.setAttribute(
      'position',
      new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3)
    )
    notInterleaved.geometry.setAttribute(
      'normal',
      new Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3)
    )

    const drawn = buildDrawnFaces([
      moved,
      indexed,
      notInterleaved,
      face(material),
    ])

    expect(drawn.unbatched).toEqual([moved, indexed, notInterleaved])
    expect(console.warn).toHaveBeenCalledTimes(3)
    expect(values(drawn.batches[0], FACE_INDEX_ATTRIBUTE)).toEqual([3, 3, 3])
  })

  it('draws faces with other attributes on their own', () => {
    const material = new MeshBasicMaterial()
    const texturedFace = face(material)
    texturedFace.geometry.setAttribute(
      'uv',
      new Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2)
    )
    texturedFace.matrixWorld.makeTranslation(5, 0, 0)
    const plainFace = face(material)

    const drawn = buildDrawnFaces([texturedFace, plainFace])

    expect(drawn.unbatched).toEqual([texturedFace])
    expect(console.warn).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('Drawing a face on its own')
    )
    expect(drawn.batches).toHaveLength(1)
    expect(values(drawn.batches[0], FACE_INDEX_ATTRIBUTE)).toEqual([1, 1, 1])
    const [copy] = drawn.objects.slice(1)
    expect(copy.geometry).toBe(texturedFace.geometry)
    expect(copy.material).toBe(material)
    expect(copy.matrix.equals(texturedFace.matrixWorld)).toBe(true)
  })

  it('batches transparent faces too, sorting them before each draw', () => {
    const opaque = new MeshBasicMaterial()
    const glass = new MeshBasicMaterial({ transparent: true, opacity: 0.4 })

    const drawn = buildDrawnFaces([face(glass), face(opaque), face(glass)])

    expect(drawn.unbatched).toEqual([])
    const [glassBatch, opaqueBatch] = drawn.batches
    expect(values(glassBatch, FACE_INDEX_ATTRIBUTE)).toEqual([0, 0, 0, 2, 2, 2])
    expect(glassBatch.geometry.index).not.toBeNull()
    // The sort draws the batch in one pass, so it has its own copy of the
    // material: faces drawn on their own with the original keep two passes.
    expect(glassBatch.material).not.toBe(glass)
    expect(glassBatch.material).toMatchObject({
      opacity: 0.4,
      forceSinglePass: true,
    })
    expect(glass.forceSinglePass).toBe(false)
    expect(opaqueBatch.material).toBe(opaque)
    expect(opaqueBatch.geometry.index).toBeNull()
  })

  it('draws curved transparent faces on their own', () => {
    const glass = new MeshBasicMaterial({ transparent: true, opacity: 0.4 })
    const opaque = new MeshBasicMaterial()
    const tilted = [0, 0, 1, 0, 0, 1, 0.6, 0, 0.8]
    const curvedGlass = face(glass, undefined, tilted)
    const flatGlass = face(glass)
    const curvedOpaque = face(opaque, undefined, tilted)

    const drawn = buildDrawnFaces([curvedGlass, flatGlass, curvedOpaque])

    expect(drawn.unbatched).toEqual([curvedGlass])
    expect(
      drawn.batches.map((batch) => values(batch, FACE_INDEX_ATTRIBUTE))
    ).toEqual([
      [1, 1, 1],
      [2, 2, 2],
    ])
  })

  it('tints draw objects by face ID while keeping source meshes and depth bias', () => {
    const base = new MeshBasicMaterial({
      color: '#888888',
      side: DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: 0.25,
      polygonOffsetUnits: 16,
    })
    const glass = new MeshBasicMaterial({ color: '#333333', transparent: true })
    const faces = [face(base), face(base), face(base), face(glass), face(glass)]
    faces[0].userData.faceUuid = 'colored'
    faces[2].userData.faceUuid = 'colored'
    faces[2].matrixWorld.makeTranslation(1, 0, 0)
    faces[3].userData.faceUuid = 'colored'

    const drawn = buildDrawnFaces(faces, new Map([['colored', '#3355ff']]))

    expect(drawn.faces).toBe(faces)
    const [tinted, original, transparent] = drawn.batches
    expect(values(tinted, FACE_INDEX_ATTRIBUTE)).toEqual([0, 0, 0])
    expect(values(original, FACE_INDEX_ATTRIBUTE)).toEqual([1, 1, 1])
    expect(values(transparent, FACE_INDEX_ATTRIBUTE)).toEqual([
      3, 3, 3, 4, 4, 4,
    ])
    expect((tinted.material as MeshBasicMaterial).color.getHexString()).toBe(
      '3355ff'
    )
    expect(tinted.material).toMatchObject({
      side: DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: 0.25,
      polygonOffsetUnits: 16,
    })
    expect(original.material).toBe(base)
    expect((transparent.material as MeshBasicMaterial).color).toEqual(
      glass.color
    )
    expect(drawn.unbatched).toEqual([faces[2]])
    expect(drawn.objects.at(-1)?.material).toBe(tinted.material)
    expect(faces[0].material).toBe(base)
    expect(faces[2].material).toBe(base)
    expect(base.color.getHexString()).toBe('888888')
    const dispose = vi.spyOn(tinted.material, 'dispose')
    disposeDrawnFaces(drawn)
    expect(dispose).toHaveBeenCalledOnce()
  })

  it('disposes the batches, not the faces they share geometry with', () => {
    const material = new MeshBasicMaterial()
    const batched = face(material)
    const unbatched = face(material)
    unbatched.geometry.setAttribute(
      'uv',
      new Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2)
    )
    const drawn = buildDrawnFaces([batched, unbatched])
    const disposeBatch = vi.spyOn(drawn.batches[0].geometry, 'dispose')
    const disposeFace = vi.spyOn(batched.geometry, 'dispose')
    const disposeUnbatched = vi.spyOn(unbatched.geometry, 'dispose')

    disposeDrawnFaces(drawn)

    expect(disposeBatch).toHaveBeenCalledOnce()
    expect(disposeFace).not.toHaveBeenCalled()
    expect(disposeUnbatched).not.toHaveBeenCalled()
  })

  it('disposes the copies of materials that batches have, not the originals', () => {
    const glass = new MeshBasicMaterial({ transparent: true, opacity: 0.4 })
    const opaque = new MeshBasicMaterial()
    const drawn = buildDrawnFaces([face(glass), face(opaque)])
    const [glassBatch] = drawn.batches
    const disposeCopy = vi.spyOn(
      glassBatch.material as MeshBasicMaterial,
      'dispose'
    )
    const disposeGlass = vi.spyOn(glass, 'dispose')
    const disposeOpaque = vi.spyOn(opaque, 'dispose')

    disposeDrawnFaces(drawn)

    expect(disposeCopy).toHaveBeenCalledOnce()
    expect(disposeGlass).not.toHaveBeenCalled()
    expect(disposeOpaque).not.toHaveBeenCalled()
  })
})
