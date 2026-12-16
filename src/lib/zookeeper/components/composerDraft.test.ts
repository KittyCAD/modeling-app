import { renderHook, act } from '@testing-library/react'
import { expect, it } from 'vitest'
import { useComposerDraft } from '@src/lib/zookeeper/components/composerDraft'

it('restores conversation text and keeps live speech between the words around the selection', () => {
  const key = crypto.randomUUID()
  localStorage.setItem('zds.zookeeper.draft.' + key, 'Make a box in red')
  const { result, rerender } = renderHook(
    (id: string) => useComposerDraft(id),
    { initialProps: key }
  )
  const { draft } = result.current
  act(() => {
    draft.startSpeech(7, 10)
    draft.insertSpeech('small', false)
  })
  expect(result.current.text).toBe('Make a small in red')
  act(() => {
    draft.insertSpeech('small bracket', true)
    draft.insertSpeech('with holes', true)
  })
  rerender(crypto.randomUUID())
  expect(result.current.text).toBe('')
  rerender(key)
  expect(result.current.text).toBe('Make a small bracket with holes in red')
  expect(localStorage.getItem('zds.zookeeper.draft.' + key)).toBe(
    result.current.text
  )
  act(() => draft.setText(''))
  expect(localStorage.getItem('zds.zookeeper.draft.' + key)).toBeNull()
})
