// @vitest-environment node
import { it, expect, vi } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { inspectFile } from '@src/lib/kcl/dfm/registry/electron'

vi.mock('electron', () => ({ app: {} }))

const fixtures = process.env.DFM_TEST_PARTS
it.runIf(fixtures)(
  'reads the installed patterns and returns the wall and bottom of the fixture through the desktop adapter',
  async () => {
    const bytes = await readFile(
      join(fixtures ?? '', 'block-with-single-blind-hole.3dm')
    )
    const response = await inspectFile(
      join('assets', 'dfm', process.platform + '-' + process.arch),
      {
        id: crypto.randomUUID(),
        bytes,
        index: 0,
        pattern: 'blind',
      },
      new AbortController().signal
    )
    expect(response.ok).toBe(true)
    if (!response.ok) return
    const { faces, holes } = response.result
    expect(holes).toHaveLength(1)
    expect(faces.every((face) => !!face.mesh)).toBe(true)
    expect(
      faces
        .filter((face) => holes[0].faces.includes(face.id))
        .map((face) => face.surface)
    ).toEqual(expect.arrayContaining(['Cylinder', 'Planar']))
  }
)

it.runIf(fixtures)(
  'maps the two unsplit KCL bores to distinct rendered faces',
  async () => {
    const bytes = await readFile(
      join(fixtures ?? '', 'kcl-two-through-holes.3dm')
    )
    const response = await inspectFile(
      join('assets', 'dfm', process.platform + '-' + process.arch),
      { id: crypto.randomUUID(), bytes, index: 0, pattern: 'through' },
      new AbortController().signal
    )
    if (!response.ok) throw new Error(response.error)
    const { holes, faces, failures } = response.result
    expect(failures).toEqual([])
    expect(holes.map((hole) => hole.faces.length)).toEqual([1, 1])
    const walls = faces.filter(
      (face) => face.surface === 'Cylinder' && face.mesh
    )
    expect(walls).toHaveLength(2)
    expect(new Set(holes.flatMap((hole) => hole.faces))).toEqual(
      new Set(walls.map((face) => face.id))
    )
  }
)
