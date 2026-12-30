import { existsSync } from 'node:fs'
import {
  link,
  mkdir,
  readFile,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { join } from 'node:path'
import { withWorldDraft } from '@src/lib/playground/worldDraft'
import { describe, expect, it, vi } from 'vitest'

describe('Playground world drafts', () => {
  it('round trips text and returns edits independently of the source', async () => {
    const source = {
      'src/main.ts': 'export const level = 1',
      'src/old.ts': 'obsolete',
      'notes.md': '\uFEFFlake \u2600\r\n',
      'empty.txt': '',
    }
    let root = ''
    const draft = await withWorldDraft(source, async (cwd) => {
      root = cwd
      expect(existsSync(join(cwd, '.git'))).toBe(false)
      const main = join(cwd, 'src', 'main.ts')
      expect(await readFile(main, 'utf8')).toBe(source['src/main.ts'])
      await writeFile(main, 'export const level = 2')
      await unlink(join(cwd, 'src', 'old.ts'))
      await mkdir(join(cwd, 'art'))
      await writeFile(join(cwd, 'art', 'fish.svg'), '<svg/>')
      await writeFile(join(cwd, '.env'), 'excluded')
      await mkdir(join(cwd, 'src', '.cache'))
      await writeFile(join(cwd, 'src', '.cache', 'unused.js'), 'excluded')
      return { title: 'New level' }
    })
    expect(draft).toEqual({
      result: { title: 'New level' },
      files: {
        'src/main.ts': 'export const level = 2',
        'art/fish.svg': '<svg/>',
        'notes.md': source['notes.md'],
        'empty.txt': '',
      },
    })
    expect(source['src/main.ts']).toBe('export const level = 1')
    expect(existsSync(root)).toBe(false)
  })

  it('cleans up even when editing fails', async () => {
    const failure = new Error('cancelled')
    let root = ''
    await expect(
      withWorldDraft({}, async (cwd) => {
        root = cwd
        await writeFile(join(cwd, 'partial.ts'), 'partial')
        throw failure
      })
    ).rejects.toBe(failure)
    expect(existsSync(root)).toBe(false)
  })

  it.each([
    '../escape.ts',
    'C:/absolute.ts',
    'outside\\file.ts',
    '.hidden/readme.md',
    'readme.txt:private.ts',
    'CON.ts',
    'credentials.json',
    'secrets/secret.txt',
    'binary.exe',
  ])('rejects %s before starting the editor', async (name) => {
    const edit = vi.fn(async () => {})
    await expect(withWorldDraft({ [name]: 'content' }, edit)).rejects.toThrow()
    expect(edit).not.toHaveBeenCalled()
  })

  it.each([
    ['data.txt', Buffer.from([0x61, 0, 0x62])],
    ['image.svg', Buffer.from([0xff, 0x80])],
    ['file.zip', Buffer.from('unsupported')],
    ['credentials.json', Buffer.from('{}')],
  ] as const)(
    'rejects invalid output in %s and cleans up',
    async (name, bytes) => {
      let root = ''
      await expect(
        withWorldDraft({}, async (cwd) => {
          root = cwd
          await writeFile(join(cwd, name), bytes)
        })
      ).rejects.toThrow()
      expect(existsSync(root)).toBe(false)
    }
  )

  it.each(['hard link', 'directory link'])(
    'rejects a %s without deleting its target',
    async (kind) => {
      const other = { 'outside.txt': 'intact' }
      await withWorldDraft(other, async (outside) => {
        const target = join(outside, 'outside.txt')
        await expect(
          withWorldDraft({}, async (cwd) => {
            expect(cwd).not.toEqual(outside)
            if (kind === 'hard link') {
              await link(target, join(cwd, 'link.txt'))
            } else {
              await symlink(outside, join(cwd, 'linked'), 'junction')
            }
          })
        ).rejects.toThrow('unsupported file or path')
        expect(await readFile(target, 'utf8')).toBe('intact')
      })
    }
  )

  it('applies aggregate byte limits on both sides of the edit', async () => {
    const text = '\u00e9'.repeat((5 * 1024 * 1024) / 2)
    const edit = vi.fn(async () => {})
    await expect(
      withWorldDraft({ 'a.md': text, 'b.md': 'x' }, edit)
    ).rejects.toThrow('5 MiB')
    expect(edit).not.toHaveBeenCalled()
    await expect(
      withWorldDraft({ 'a.md': text }, async (cwd) => {
        await writeFile(join(cwd, 'b.md'), 'x')
      })
    ).rejects.toThrow('5 MiB')
  })

  it('limits the number of files even for empty files', async () => {
    const many = Object.fromEntries(
      Array.from({ length: 257 }, (_, i) => [`${i}.txt`, ''])
    )
    const edit = vi.fn(async () => {})
    await expect(withWorldDraft(many, edit)).rejects.toThrow('256 files')
    expect(edit).not.toHaveBeenCalled()
  })
})
