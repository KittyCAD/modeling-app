import { editWorldData } from '@src/lib/playground/worldData'
import { expect, it } from 'vitest'

const file = 'map/build.json'
const other = 'hud.json'
const source = '[\n  {"x":1.00,"y":0},\n  {"coords":[2,3],"mark":"🦚"}\n]\n'
const files = Object.freeze({
  [file]: source,
  [other]: 'true',
  'game.ts': '{}',
  'unused.json': '{}',
})
const imported = new Set([file, other, 'game.ts'])
const change = { file, path: [1, 'coords'], before: [2, 3], after: [4, 5] }
function apply(...changes: unknown[]) {
  return editWorldData(files, imported, JSON.stringify(changes))
}

it('replaces only targeted values, preserving unrelated text and input snapshot', () => {
  expect(
    apply(
      change,
      { file, path: [1, 'mark'], before: '🦚', after: '🎲' },
      { file: other, path: [], before: true, after: { enabled: false } }
    )
  ).toEqual({
    ...files,
    [file]: source.replace('[2,3]', '[4,5]').replace('🦚', '🎲'),
    [other]: '{"enabled":false}',
  })
  expect(files[file]).toBe(source)
})

it('accepts literal object keys and compares old JSON objects irrespective of field order', () => {
  const values = { [file]: '{"a/b~x":{"0":{"a":1,"b":true}}}' }
  const command = JSON.stringify([
    { file, path: ['a/b~x', '0'], before: { b: true, a: 1 }, after: null },
  ])
  expect(editWorldData(values, imported, command)).toEqual({
    [file]: '{"a/b~x":{"0":null}}',
  })
})

it('rejects stale, overlapping or invalid batches without partial edits', () => {
  for (const invalid of [
    change,
    { ...change, path: [1, 'coords', 0], before: 4, after: 7 },
    { ...change, path: [1], before: { coords: [4, 5], mark: '🦚' } },
    { ...change, path: [10] },
    { ...change, path: [1, 'missing'] },
    { ...change, path: ['0', 'x'], before: 1 },
    { ...change, path: ['length'], before: 2 },
    { ...change, path: [0, 'constructor'] },
    { ...change, path: [0, '__proto__'] },
    { ...change, path: [0, 'x'], before: 99 },
    { ...change, path: [0, 'x'], before: 1, after: 1 },
    {
      ...change,
      path: [0, 'x'],
      before: 1,
      after: JSON.parse('{"__proto__":1}'),
    },
    { ...change, file: 'game.ts', path: [], before: {} },
    { ...change, file: 'unused.json', path: [], before: {} },
    { ...change, file: '../outside.json' },
    { file: other, path: [], before: true },
    { file: other, path: [], before: true, after: 'a'.repeat(65536) },
    1,
    null,
  ]) {
    expect(apply(change, invalid)).toBeUndefined()
  }
  expect(files[file]).toBe(source)
  expect(apply()).toBeUndefined()
  expect(editWorldData(files, imported, 'no JSON')).toBeUndefined()
})

it('rejects unsafe file names even if supplied by an invalid caller', () => {
  const name = '../outside.json'
  expect(
    editWorldData(
      { [name]: '0' },
      new Set([name]),
      JSON.stringify([{ file: name, path: [], before: 0, after: 1 }])
    )
  ).toBeUndefined()
})
