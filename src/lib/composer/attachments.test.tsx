import { renderHook } from '@testing-library/react'
import { it, expect, vi } from 'vitest'
import { useFileDraft } from '@src/lib/composer/attachments'

it('discards a capture that finishes after switching drafts', () => {
  const setItems = vi.fn()
  const view = renderHook(
    (owner: object) => useFileDraft({ owner, items: [], setItems }),
    { initialProps: {} }
  )
  const attach = view.result.current.append
  view.rerender({})
  attach([new File([], 'shot.png')])
  expect(setItems).not.toHaveBeenCalled()
})
