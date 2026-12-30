import { expect, it } from 'vitest'
import { signal } from '@preact/signals-core'
import type { Editor } from '@src/lib/editors/registry/contract'
import {
  pluginFeedback,
  registerPluginFeedback,
} from '@src/lib/personalPlugins/feedback'
import { pluginPrompt } from '@src/lib/personalPlugins/authoring'

it('does not borrow checks from another opening, stale text or a closed area', () => {
  const editor = {
    contents: signal('view'),
    signal: new AbortController().signal,
  } as Editor
  const release = registerPluginFeedback(editor, () => ['theme/contrast'])
  expect(pluginFeedback(editor, 'view')).toEqual(['theme/contrast'])
  expect(pluginFeedback({ ...editor }, 'view')).toBeUndefined()
  expect(pluginFeedback(editor, 'old')).toBeUndefined()
  release()
  expect(pluginFeedback(editor, 'view')).toBeUndefined()
})
it('limits feedback to static Studio guidance and recognized rule codes', () => {
  const text = `<button style={{color:'#111'}}>proprietary design</button>`
  expect(pluginPrompt('random.tsx', text)).toBeUndefined()
  const hint = pluginPrompt('view.tsx', text, [
    'theme/contrast',
    'secret' as never,
  ])
  expect(hint).toContain('theme/fixed-color')
  expect(hint).toContain('theme/contrast')
  expect(hint).not.toMatch(/secret|proprietary|#111/)
  expect(
    pluginPrompt(
      'entry.zds.ts',
      "export default {metadata:{},editor:{controller:'./a',view:'./b'}}"
    )
  ).toContain('useController')
})
