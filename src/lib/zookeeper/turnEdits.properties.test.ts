import fc from 'fast-check'
import { expect, it, vi } from 'vitest'
import { turnEdits, type Edit } from '@src/lib/zookeeper/turnEdits'

it('finishes with exactly the accepted prefix when a queued series of patches is interrupted', async () => {
  const edit = fc.record({
    path: fc.constantFrom('main.kcl', 'notes.md', 'parts/tab.kcl'),
    contents: fc.string(),
  })
  await fc.assert(
    fc.asyncProperty(
      fc.array(edit, { maxLength: 8 }),
      edit,
      fc.array(edit, { maxLength: 8 }),
      fc.constantFrom('cancel', 'write failure', 'disconnect'),
      async (before, current, after, interruption) => {
        const controller = new AbortController()
        const accepted: Edit[] = []
        const groups: Edit[][] = []
        const finish = () => groups.push([...accepted])
        const fail = vi.fn()
        let started = 0
        const turn = turnEdits(
          { applyEdits: vi.fn(), finish },
          async (_, edits) => {
            const index = started++
            await Promise.resolve()
            if (index === before.length) {
              if (interruption === 'cancel') controller.abort()
              if (interruption === 'write failure')
                throw new Error('write failed')
            }
            accepted.push(...edits)
          },
          controller.signal,
          fail
        )
        const patches = [...before, current, ...after]
        for (const { path, contents } of patches) {
          turn.receive({
            type: 'edit_kcl_code',
            status_code: 200,
            outputs: { [path]: contents, 'other.kcl': 'unchanged' },
            zookeeper_edit_patch: {
              changed_files: [{ status: 'modified', path }],
            },
          })
        }
        // Disconnect drains the queue. Cancel finishes the in-flight write only.
        await turn.finish()
        expect(groups).toEqual([accepted])
        expect(fail).toHaveBeenCalledTimes(
          interruption === 'write failure' ? 1 : 0
        )
        if (interruption === 'write failure')
          expect(fail).toHaveBeenCalledWith(new Error('write failed'))
        expect(accepted).toEqual(
          interruption === 'disconnect'
            ? patches
            : interruption === 'cancel'
              ? [...before, current]
              : before
        )
      }
    )
  )
})
