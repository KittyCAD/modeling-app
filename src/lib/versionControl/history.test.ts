import {
  addPage,
  canRead,
  compareFiles,
  compareText,
  lanes,
  textLimit,
} from '@src/lib/versionControl/history'
import type {
  Revision,
  RevisionFile,
} from '@src/lib/versionControl/registry/contract'
import { describe, expect, it } from 'vitest'

const row = (id: string, parent?: string, current = false): Revision => ({
  id,
  title: id,
  label: id,
  createdAt: '',
  parent,
  current,
  ancestry: parent ? 'recorded' : 'root',
})
describe('Recorded ancestry', () => {
  it('keeps the current line straight while alternate children rejoin their recorded parent', () => {
    const result = lanes([
      row('D', 'B'),
      row('C', 'B', true),
      row('B', 'A'),
      row('A'),
    ])
    expect([...result.main]).toEqual(['C', 'B', 'A'])
    expect(result.track.map((line) => line.lane)).toEqual([1, 0, 0, 0])
    expect(result.track[1].pass).toEqual([1])
    expect(result.track[2].incoming.sort()).toEqual([0, 1])
    expect(result.track[3].incoming).toEqual([0])
  })
  it('does not fabricate ancestry between legacy or unloaded versions', () => {
    const data = lanes([
      row('C', 'unloaded'),
      { ...row('B', 'A'), ancestry: 'legacy_unknown' },
      row('A'),
    ])
    expect(data.track[0].missing).toBe(true)
    expect(data.track.every((v) => !v.linked)).toBe(true)
    expect(data.track[2].incoming).toEqual([])
  })
  it('terminates malformed cycles, appends overlapping pages once and ignores a repeated next cursor', () => {
    const rows = [row('A', 'B', true), row('B', 'A')]
    expect(lanes(rows).track[1].linked).toBe(false)
    expect(
      addPage(
        { items: rows },
        { items: [rows[1], row('C')], nextCursor: 'page' },
        'page'
      )
    ).toEqual({ items: [...rows, row('C')], nextCursor: undefined })
  })
})

const enc = (s: string) => new TextEncoder().encode(s)
describe('Saved file comparison', () => {
  it('compares checksums rather than version-specific file IDs or size alone', () => {
    const file = (path: string, id: string, hash?: string): RevisionFile => ({
      path,
      id,
      hash,
      bytes: 16,
    })
    const a = {
      id: 'old',
      files: [
        file('manual.md', '1'),
        file('main.kcl', '2', 'ab'),
        file('note.txt', '3'),
        file('unchanged', '4', 'ff'),
      ],
    }
    const b = {
      id: 'new',
      entrypoint: 'main.kcl',
      files: [
        file('main.kcl', '5', 'a3'),
        file('drawing.svg', '6'),
        file('note.txt', '7'),
        file('unchanged', '8', 'ff'),
      ],
    }
    expect(compareFiles(b, a).map((v) => [v.path, v.change])).toEqual([
      ['main.kcl', 'Modified'],
      ['drawing.svg', 'Added'],
      ['manual.md', 'Removed'],
      ['note.txt', 'Unverified'],
      ['unchanged', 'Unchanged'],
    ])
    expect(compareFiles(a, b).find((p) => p.path === 'manual.md')?.change).toBe(
      'Added'
    )
    expect(compareFiles(a).every((p) => p.change === 'File')).toBe(true)
  })
  it('numbers insertions and removals independently, including the last line without an EOL', () => {
    const result = compareText(enc('a\nb\n'), enc('a\nc'))
    expect(result).toMatchObject({
      added: 1,
      removed: 1,
      lines: [
        { before: 1, after: 1, kind: 'same' },
        { before: 2, after: undefined, kind: 'remove' },
        { before: undefined, after: 2, text: 'c', last: true, kind: 'add' },
      ],
    })
    expect(compareText(undefined, enc('x'))).toMatchObject({
      added: 1,
      removed: 0,
    })
    expect(compareText(enc('x\n'), undefined)).toMatchObject({
      added: 0,
      removed: 1,
    })
    expect(compareText(undefined, enc('x'), false)).toMatchObject({
      added: 0,
      removed: 0,
    })
  })
  it('handles unsupported data and bounded previews without dropping files from the comparison', () => {
    const large = { id: 'file', path: 'main.kcl', bytes: textLimit + 1 }
    expect(canRead({ path: 'main.kcl', change: 'File', b: large })).toContain(
      '256 KB'
    )
    expect(canRead({ path: 'model.step', change: 'Added' })).toContain('Binary')
    for (const bytes of [
      new Uint8Array([255]),
      enc('a\0b'),
      enc('a\n'.repeat(4050)),
      enc('a'.repeat(textLimit + 1)),
    ]) {
      expect(compareText(undefined, bytes)).toBeInstanceOf(Error)
    }
  })
})

describe('Inline dimension edits', () => {
  it('highlights only the changed tokens without rewriting the original text', () => {
    const before = ' edge = line(start = [0, 73mm], end = [4mm, 0])'
    const after = ' edge = line(start = [0, 91mm], end = [4mm, 0])'
    const result = compareText(enc(before), enc(after))
    if (result instanceof Error) {
      expect.fail(result.message)
    }
    expect(
      result.lines.map((line) => line.tokens?.map((t) => t.text).join(''))
    ).toEqual([before, after])
    expect(
      result.lines.flatMap((line) =>
        line.tokens?.filter((t) => t.changed).map((t) => t.text)
      )
    ).toEqual(['73mm', '91mm'])
  })
  it('does not align unequal groups of lines or giant literals', () => {
    for (const before of ['a\nb\n', `check = ${'a'.repeat(4096)}`]) {
      const result = compareText(enc(before), enc('check = 7'))
      if (result instanceof Error) {
        expect.fail(result.message)
      }
      expect(result.lines.some((l) => l.tokens)).toBe(false)
    }
  })
  it('enforces the line ceiling with or without a final newline', () => {
    const atLimit = 'x\n'.repeat(4000)
    expect(compareText(undefined, enc(atLimit), false)).not.toBeInstanceOf(
      Error
    )
    expect(compareText(undefined, enc(`${atLimit}x`), false)).toBeInstanceOf(
      Error
    )
  })
})
