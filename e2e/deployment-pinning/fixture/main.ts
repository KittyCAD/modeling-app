/* eslint-disable no-restricted-imports -- This isolated production fixture uses real local module paths rather than application aliases. */
import { createEditorDocument } from '@src/lib/editors/document'
import { label } from './shared'

const initial = '@settings(kclVersion = 3.0)\nanswer = 1'
const { document: editor } = createEditorDocument(initial)
document.body.dataset.initializations = String(
  Number(document.body.dataset.initializations ?? 0) + 1
)
const root = document.getElementById('root')!
root.innerHTML =
  '<output data-testid="deployment"></output><textarea aria-label="KCL source"></textarea><button id="load">Open lazy feature</button><button id="undo">Undo</button><output class="lazy-result" data-testid="result"></output>'
root.querySelector('[data-testid="deployment"]')!.textContent = label
const textarea = root.querySelector('textarea')!
textarea.value = editor.contents.peek()
textarea.addEventListener('input', () => {
  editor.dispatch({
    changes: { from: 0, to: editor.state.doc.length, insert: textarea.value },
  })
})
root.querySelector('#undo')!.addEventListener('click', () => {
  editor.undo()
  textarea.value = editor.contents.peek()
})
root.querySelector('#load')!.addEventListener('click', () => {
  import('./feature')
    .then((module) => module.describe())
    .then((result) => {
      root.querySelector('[data-testid="result"]')!.textContent = result
    })
    .catch((error) => {
      root.querySelector('[data-testid="result"]')!.textContent =
        `Error: ${error.message}`
    })
})
