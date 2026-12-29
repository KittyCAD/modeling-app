import { type Item, indexModel, validateItems } from '@src/lib/modelTree/model'
import { writeIfc } from '@src/lib/modelTree/writeIfc'
import { describe, expect, it } from 'vitest'

const mesh = {
  points: [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
  ],
  triangles: [[0, 1, 2]],
}

const items: Item[] = [
  { id: 'p', kind: 'Project', name: 'Plant', tag: 'P' },
  { id: 'b', parent: 'p', kind: 'Building', name: 'Hall', tag: 'H' },
  { id: 'a', parent: 'b', kind: 'Assembly', name: 'Skid', tag: 'S' },
  { id: 'd', parent: 'a', kind: 'Assembly', name: 'Equipment', tag: 'EQ' },
  {
    id: 'm',
    parent: 'd',
    kind: 'Pump',
    name: 'Duty pump',
    tag: 'M1',
    body: 'solid-id',
  },
]
describe('model hierarchy', () => {
  it('selects the descendant solid once across overlapping rows', () => {
    expect(
      indexModel(items).partsUnder([items[2], items[3], items[4]])
    ).toEqual([items[4]])
  })
  it('accepts 255 Unicode characters but rejects 256 before writing a name', () => {
    const limit = { ...items[0], name: `${'A'.repeat(254)}🌊` }
    const tooLong = { ...limit, name: `${limit.name}a` }
    expect(() => validateItems([limit])).not.toThrow()
    expect(() => writeIfc([limit], new Map())).not.toThrow()
    expect(() => validateItems([tooLong])).toThrow('255 characters')
    expect(() => writeIfc([tooLong], new Map())).toThrow('255 characters')
  })
  it.each(['Assembly', 'Pump'])(
    'checks %s tags before editing and exporting',
    (kind) => {
      const geometry = new Map([['solid-id', mesh]])
      const tagged = (tag: string) =>
        items.map((item) => (item.kind === kind ? { ...item, tag } : item))
      const limit = `${'A'.repeat(254)}🌊`
      expect(() => writeIfc(tagged(limit), geometry)).not.toThrow()
      const invalid = tagged(`${limit}a`)
      expect(() => validateItems(invalid)).toThrow('IFC tags')
      expect(() => writeIfc(invalid, geometry)).toThrow('IFC tags')
    }
  )
  it('rejects cycles', () => {
    expect(() =>
      validateItems(
        items.map((i) => (i.id === 'a' ? { ...i, parent: 'd' } : i))
      )
    ).toThrow(/cycle/)
  })
  it('escapes quotes and encodes backslashes, newlines and Unicode in STEP strings', () => {
    const project = { ...items[0], name: "D'Arc\\\nÉ🌊" }
    const output = writeIfc([project], new Map())
    expect(output).toContain("'D''Arc\\X2\\005C000A00C9D83CDF0A\\X0\\'")
    expect(() => writeIfc([], new Map())).toThrow(/exactly one Project/)
  })
  it('exports the part geometry, tag and inherited assembly path as IFC4', () => {
    const geometry = new Map([['solid-id', mesh]])
    const output = writeIfc(items, geometry)
    expect(output).toContain("FILE_SCHEMA(('IFC4'))")
    expect(output).toContain('=IFCPUMP(')
    expect(output).toContain('=IFCTRIANGULATEDFACESET(')
    expect(output).toContain(
      "IFCPROPERTYSINGLEVALUE('EquipmentTag',$,IFCTEXT('M1'),$)"
    )
    expect(output).toContain(
      "IFCPROPERTYSINGLEVALUE('AssemblyPath',$,IFCTEXT('P / H / S / EQ / M1'),$)"
    )
  })
})

it('exports pump and valve identity and typed property values without guessing from text', () => {
  const valve: Item = {
    id: 'isolation',
    kind: 'Valve',
    parent: 'd',
    tag: 'V1',
    name: 'Isolation',
    body: 'valve-id',
    properties: { Open: false, Ratio: 0.25, Code: '007' },
  }
  const output = writeIfc(
    [...items, valve],
    new Map([
      ['solid-id', mesh],
      ['valve-id', mesh],
    ])
  )
  expect(output).toMatch(/=IFCPUMP\('[^']{22}',\$,'Duty pump',.*'M1',/)
  expect(output).toMatch(/=IFCVALVE\('[^']{22}',\$,'Isolation',.*'V1',/)
  for (const id of ['m', 'isolation']) {
    expect(output).toContain(`'KclSourceId',$,IFCTEXT('${id}')`)
  }
  expect(output).toContain("'Open',$,IFCBOOLEAN(.F.)")
  expect(output).toContain("'Ratio',$,IFCREAL(0.25)")
  expect(output).toContain("'Code',$,IFCTEXT('007')")
})

it('keeps distinct GlobalIds for repeated pumps across a geometry change', () => {
  const standby: Item = {
    ...items[4],
    id: 'standby',
    name: 'Standby pump',
    tag: 'M2',
    body: 'second-solid',
  }
  const exportPumps = (height: number) =>
    writeIfc(
      [...items, standby],
      new Map([
        ['solid-id', mesh],
        [
          'second-solid',
          {
            ...mesh,
            points: [
              [0, 0, 0],
              [1, 0, 0],
              [0, height, 0],
            ],
          },
        ],
      ])
    )
  const pumpIds = (file: string) =>
    new Map(
      Array.from(
        file.matchAll(/=IFCPUMP\('([^']{22})'.*?'(M[12])',/g),
        ([, id, tag]) => [tag, id] as const
      )
    )
  const before = exportPumps(1)
  const after = exportPumps(2)
  expect(after.match(/=IFCCARTESIANPOINTLIST3D.*/g)).not.toEqual(
    before.match(/=IFCCARTESIANPOINTLIST3D.*/g)
  )
  const ids = pumpIds(before)
  expect(ids.size).toBe(2)
  expect(ids.get('M1')).not.toBe(ids.get('M2'))
  expect(pumpIds(after)).toEqual(ids)
})
