import { contribute, factory } from '../core/architecture.ts'
import { workspace } from '../workspace/contract.ts'
import type { Extension } from '@codemirror/state'

function language(id: string, suffix: `.${string}`, extensions: () => Promise<Extension>) {
  return [
    contribute(workspace.editorLanguages, { id, matches: suffix }),
    contribute(workspace.codeEditorExtensions, { id, matches: (source) => source.languageId === id, extensions }),
  ]
}

export const editorLanguageExtension = factory({
  create: () => ({
    exports: undefined,
    items: [
      ...language('KCL', '.kcl', () => import('virtual:prototype-kcl').then(({ kcl }) => kcl())),
      ...language('Markdown', '.md', () => import('@codemirror/lang-markdown').then(({ markdown }) => markdown())),
      ...language('JavaScript', '.js', () => import('@codemirror/lang-javascript').then(({ javascript }) => javascript())),
      ...language('TypeScript', '.ts', () => import('@codemirror/lang-javascript').then(({ javascript }) => javascript({ typescript: true }))),
      ...language('Rust', '.rs', () => import('@codemirror/lang-rust').then(({ rust }) => rust())),
      ...language('Python', '.py', () => import('@codemirror/lang-python').then(({ python }) => python())),
    ],
  }),
})
