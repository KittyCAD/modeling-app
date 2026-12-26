import { bounds } from '@src/lib/printing/geometry'
import { layerNumbers } from '@src/lib/printing/layer'
import { withFilament } from '@src/lib/printing/materials'
import {
  type Frame,
  printSize,
  quarterTurn,
  upright,
  validPlacement,
} from '@src/lib/printing/orientation'
import { composePlate, placeProject } from '@src/lib/printing/project'
import {
  arrange,
  arrangePlate,
  defaultSettings,
  fitScale,
  lowestPlacement,
  validateSettings,
} from '@src/lib/printing/slicing'
import { toolpaths } from '@src/lib/printing/toolpaths'
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'

const settings = defaultSettings('x1c')

describe('Layer finder', () => {
  it('enumerates sparse and overlapping path types using original layer numbers', () => {
    const layers = [1, 9, 10, 1, 17, 24].map((kinds) => ({ kinds }))
    expect(layerNumbers(layers)).toEqual([1, 2, 3, 4, 5, 6])
    expect(layerNumbers(layers, 0)).toEqual([1, 2, 4, 5])
    expect(layerNumbers(layers, 3)).toEqual([2, 3, 6])
    expect(layerNumbers(layers, 4)).toEqual([5, 6])
    expect(layerNumbers(layers, 5)).toEqual([])
  })
})

describe('Bambu build volume and print orientation', () => {
  it('uses the 250 mm printable Z limit, independent of the 256 mm bed', () => {
    expect(arrange([15, 15, 250], settings)).toHaveLength(1)
    expect(arrange([15, 15, 250.1], settings)).toBeInstanceOf(Error)
    expect(arrange([248, 16, 35], settings)).toHaveLength(1)
    expect(arrange([248, 16, 35], { ...settings, brim: '5' })).toBeInstanceOf(
      Error
    )
    expect(arrange([40, 32, 15], { ...settings, copies: 9 })).toHaveLength(9)
    expect(arrange([40, 32, 15], { ...settings, copies: 10 })).toBeInstanceOf(
      Error
    )
  })
  it('offers the largest smaller scale at 0.1% steps without changing the design', () => {
    const sets = { ...settings, copies: 2, brim: '5' as const }
    for (const sizes of [
      [[270, 270, 2]],
      [
        [80, 140, 6],
        [140, 68, 3],
      ],
      [[5, 6, 400]],
    ]) {
      const suggestion = fitScale(sizes, sets)
      expect(suggestion).toBeDefined()
      if (!suggestion) return
      const place = (scale: number) =>
        arrangePlate(
          sizes.map((s) => printSize(s, { ...sets, scale })),
          { ...sets, scale }
        )
      expect(place(suggestion)).toHaveLength(sizes.length)
      expect(place(suggestion + 0.1)).toBeInstanceOf(Error)
    }
    expect(sets.scale).toBe(100)
    expect(fitScale([[22, 30, 1]], sets)).toBeUndefined()
    expect(fitScale([[500, 500, 0.2]], sets)).toBeUndefined()
    expect(fitScale([[1, 2, 4000]], sets)).toBeUndefined()
    expect(fitScale([[400, 3, 4]], { ...settings, frame: [3, 2, -1] })).toBe(
      62.5
    )
  })
  it('chooses the lowest fitting axis and preserves the requested scale', () => {
    const size = [12, 36, 111]
    const frame = lowestPlacement(size, { ...settings, scale: 150 })
    expect(frame).toBeDefined()
    if (!frame) return
    expect(printSize(size, { frame, scale: 150 })).toEqual([166.5, 54, 18])
    expect(lowestPlacement(size, { ...settings, scale: 300 })).toBeUndefined()
    expect(lowestPlacement([20, 20, 1], settings)).toBe(upright)
  })
  it('covers all 24 rotations without mirroring or drift', () => {
    const stack = [upright]
    const visited = new Set<string>()
    for (const frame of stack) {
      if (visited.has(frame.join())) continue
      visited.add(frame.join())
      expect(validPlacement({ frame, scale: 100 })).toBe(true)
      for (const axis of ['X', 'Y', 'Z'] as const) {
        let turn = quarterTurn(frame, axis)
        stack.push(turn)
        for (let n = 0; n < 3; n++) turn = quarterTurn(turn, axis)
        expect(turn).toEqual(frame)
      }
    }
    expect(visited.size).toBe(24)
    const mirrored: Frame = [2, 1, 3]
    expect(validPlacement({ frame: mirrored, scale: 100 })).toBe(false)
  })
  it('rotates normals, recenters offset coordinates and drops the scaled solid onto the bed', () => {
    const bytes = new Uint8Array(134)
    const view = new DataView(bytes.buffer)
    view.setUint32(80, 1, true)
    const values = [0, 0, 1, 5, 2, -4, 15, 2, -4, 5, 8, -1]
    values.forEach((n, i) => view.setFloat32(84 + 4 * i, n, true))
    const placement = { frame: quarterTurn(upright, 'X'), scale: 150 }
    expect(bounds(bytes, true, placement)).toEqual([15, 4.5, 9])
    expect(
      Array.from({ length: 12 }, (_, i) => view.getFloat32(84 + 4 * i, true))
    ).toEqual([0, -1, 0, -7.5, 2.25, 0, 7.5, 2.25, 0, -7.5, -2.25, 9])
  })
  it('rejects invalid settings before the worker allocates instances', () => {
    for (const patch of [
      { scale: NaN },
      { scale: 9.99 },
      { scale: 301 },
      { copies: 1.5 },
      { walls: 7 },
      { top: -1 },
      { bottom: 11 },
      { layerHeight: 0.3 },
      { infill: 101 },
    ]) {
      expect(validateSettings({ ...settings, ...patch })).toBeInstanceOf(Error)
    }
  })
})

describe('editable 3MF', () => {
  async function template(transform: string) {
    const archive = new JSZip()
    archive.file(
      '3D/3dmodel.model',
      '<model><resources/>' +
        ' '.repeat(1500) +
        '<build>\n  <item objectid="2" transform="' +
        transform +
        '" printable="1" auto_drop="1"/>\n </build>\n</model>\n'
    )
    archive.file('Metadata/project_settings.config', '{"layer_height":"0.2"}')
    return archive.generateAsync({ type: 'uint8array' })
  }
  it('preserves the master and the machine settings with several editable build items', async () => {
    const bytes = await template('1 0 0 0 1 0 0 0 1 128 128 0')
    const placed = await placeProject(bytes, [
      { x: 85, y: 64 },
      { x: 156, y: 143.25 },
    ])
    const zip = await JSZip.loadAsync(placed, { checkCRC32: true })
    const xml = await zip.file('3D/3dmodel.model')?.async('string')
    expect(xml?.match(/<item /g)).toHaveLength(2)
    expect(xml).toContain('85 64 0"')
    expect(xml).toContain('156 143.25 0"')
    expect(
      await zip.file('Metadata/project_settings.config')?.async('string')
    ).toBe('{"layer_height":"0.2"}')
  })
  it('keeps distinct meshes, their vertical placements and editable names on a mixed plate', async () => {
    async function part(z: number) {
      const zip = new JSZip()
      zip.file(
        '3D/3dmodel.model',
        '<model><resources><object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="' +
          z +
          '"/></vertices></mesh></object>' +
          '<object id="2" type="model"><components><component objectid="1" transform="1 0 0 0 1 0 0 0 1 0 0 ' +
          z +
          '"/></components></object></resources>' +
          '<build><item objectid="2" transform="1 0 0 0 1 0 0 0 1 128 128 0"/></build></model>'
      )
      zip.file(
        'Metadata/model_settings.config',
        '<config><object id="2"><metadata key="name" value="object"/><part id="1"/></object></config>'
      )
      return zip.generateAsync({ type: 'uint8array' })
    }
    const plate = [
      {
        master: await part(1.5),
        positions: [
          { x: 40, y: 70 },
          { x: 155, y: 70 },
        ],
        label: 'Axle',
      },
      {
        master: await part(4),
        positions: [{ x: 134, y: 110 }],
        label: 'Wheel & rim',
      },
    ]
    const zip = await JSZip.loadAsync(await composePlate(plate), {
      checkCRC32: true,
    })
    const model = await zip.file('3D/3dmodel.model')?.async('string')
    expect(model?.match(/<mesh>/g)).toHaveLength(2)
    expect(model?.match(/<item objectid="2"/g)).toHaveLength(2)
    expect(model).toContain(
      '<item objectid="4" transform="1 0 0 0 1 0 0 0 1 134 110 0"'
    )
    expect(model).toContain(
      '<component objectid="3" transform="1 0 0 0 1 0 0 0 1 0 0 4"/>'
    )
    const config = await zip
      .file('Metadata/model_settings.config')
      ?.async('string')
    expect(config).toContain('value="Axle"')
    expect(config).toContain('value="Wheel _ rim"')
    expect(config).toContain('<part id="3"')
    await expect(
      composePlate([
        plate[0],
        { ...plate[1], master: await template('unrecognized') },
      ])
    ).rejects.toThrow(/editable parts/)
  })
  it('fails closed if a changed exporter cannot be repositioned', async () => {
    await expect(
      placeProject(await template('unrecognized'), [{ x: 100, y: 140 }])
    ).rejects.toThrow(/layout/)
  })
})

describe('toolpath inspection', () => {
  function parse(move: string) {
    const commands = [
      'G90',
      'M83',
      '; CHANGE_LAYER',
      '; Z_HEIGHT: 0.2',
      '; LAYER_HEIGHT: 0.2',
      '; LINE_WIDTH: 0.42',
      '; FEATURE: Outer wall',
      move,
    ]
    return toolpaths(
      new TextEncoder().encode(commands.join('\n')),
      1,
      'X1 Carbon',
      new AbortController().signal
    )
  }
  it('shows physical nozzle positions and accumulates deposition by feature, ignoring travel', async () => {
    const paths = await parse(
      'G1 X32 Y24 Z0.2\nG1 X35 E0.1\nG1 X40\n; FEATURE: Brim\nG1 Y30 E0.15\n; FEATURE: Support interface\nG1 X44 E0.25'
    )
    expect(paths.bounds).toEqual([32, 26, 44, 32])
    expect(paths.lengths).toEqual([0.1, 0, 0, 0.25, 0, 0.15])
    expect(paths.layers[0].filament).toBeCloseTo(0.5)
    expect(paths.layers[0].end).toBe(3)
  })
  it('rejects a bead crossing the cutter corner even when both endpoints are outside', async () => {
    await expect(parse('G1 X10 Y28 Z0.2\nG1 X20 Y14 E0.5')).rejects.toThrow(
      /cutter/
    )
    await expect(
      parse('G1 X10 Y70 Z0.2\nG1 X60 Y18 E0.5')
    ).resolves.toBeDefined()
    await expect(parse('G1 X32 Y32 Z0.2\nG1 X255.95 E0.5')).rejects.toThrow(
      /plate edge/
    )
  })
  it('rejects absolute extrusion, missing layers and unsupported arcs', async () => {
    for (const move of [
      'G1 X40 Y40 Z0.2\nM82\nG1 X60 E1',
      'G1 X60 Y40 Z0.2',
      'G1 X40 Y40 Z0.2\nG2 X60 E1',
    ]) {
      await expect(parse(move)).rejects.toThrow(/toolpaths/)
    }
  })
})

describe('mixed plates', () => {
  it('places every body the requested number of times and respects the active brim', () => {
    const sizes = [
      [40, 14, 8],
      [26, 32, 6],
      [50, 12, 4],
    ]
    const placement = arrangePlate(sizes, { ...settings, copies: 3, brim: '8' })
    expect(placement).toHaveLength(3)
    if (placement instanceof Error) return
    const all = placement.flatMap((positions, i) => {
      expect(positions).toHaveLength(3)
      return positions.map((p) => ({ ...p, w: sizes[i][0], d: sizes[i][1] }))
    })
    for (const [i, p] of all.entries()) {
      expect(p.x - p.w / 2).toBeGreaterThanOrEqual(11)
      expect(p.y - p.d / 2).toBeGreaterThanOrEqual(11)
      expect(p.x + p.w / 2).toBeLessThanOrEqual(245)
      expect(p.y + p.d / 2).toBeLessThanOrEqual(245)
      expect(p.x - p.w / 2 >= 29 || p.y - p.d / 2 >= 39).toBe(true)
      for (const q of all.slice(i + 1)) {
        expect(
          Math.max(
            Math.abs(p.x - q.x) - (p.w + q.w) / 2,
            Math.abs(p.y - q.y) - (p.d + q.d) / 2
          )
        ).toBeGreaterThanOrEqual(20)
      }
    }
  })
  it('checks each body and the total part count before slicing', () => {
    expect(arrangePlate([], settings)).toBeInstanceOf(Error)
    expect(
      arrangePlate(
        [
          [9, 9, 1],
          [9, 9, 251],
        ],
        settings
      )
    ).toBeInstanceOf(Error)
    expect(
      arrangePlate(
        [
          [9, 9, 1],
          [9, 9, 5],
        ],
        { ...settings, copies: 5 }
      )
    ).toBeInstanceOf(Error)
    expect(
      arrangePlate(
        [
          [140, 140, 1],
          [140, 140, 5],
        ],
        settings
      )
    ).toBeInstanceOf(Error)
  })
  it('keeps machine macros and applies the P1S-specific PLA preset', () => {
    const machine = {
      machine_start_gcode: 'P1S start',
      machine_end_gcode: 'P1S end',
      inherits_group: ['process', 'spool', 'printer'],
      nozzle_temperature: ['245'],
      filament_type: ['PETG'],
    }
    const spool = {
      filament_type: ['PLA'],
      filament_flow_ratio: ['0.98', '0.98'],
      nozzle_temperature: ['220'],
      machine_start_gcode: 'X1C start',
      machine_end_gcode: 'X1C end',
    }
    const result = withFilament(machine, spool, {
      ...defaultSettings('p1s'),
      material: 'pla',
    })
    expect(result).toMatchObject({
      machine_start_gcode: 'P1S start',
      machine_end_gcode: 'P1S end',
      nozzle_temperature: ['220'],
      filament_type: ['PLA'],
      filament_flow_ratio: ['0.98', '0.985'],
      filament_retraction_speed: ['nil', '50'],
      inherits_group: [
        'process',
        'Bambu PLA Basic @BBL P1S 0.4 nozzle',
        'printer',
      ],
    })
    expect(machine.filament_type).toEqual(['PETG'])
    expect(withFilament(machine, spool, defaultSettings('p1s'))).toBeInstanceOf(
      Error
    )
  })
})
