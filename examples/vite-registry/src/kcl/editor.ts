import { contribute, factory } from '../core/architecture.ts'
import { workspace } from '../workspace/contract.ts'

export const kclEditorExtension = factory({
  create: () => ({
    exports: undefined,
    items: [
      contribute(workspace.editorFormatters, {
        id: 'kcl-format', matches: '.kcl',
        format: (text, signal) => import('./runtime.ts').then(({ formatKcl }) => formatKcl(text, signal)),
      }),
      contribute(workspace.editorLanguages, { id: 'KCL', matches: '.kcl' }),
      contribute(workspace.codeEditorExtensions, {
        id: 'kcl-language', matches: (source) => source.languageId === 'KCL',
        extensions: () => import('virtual:prototype-kcl').then(({ kcl }) => kcl()),
      }),
      contribute(workspace.codeEditorExtensions, {
        id: 'kcl-diagnostics', matches: (source) => source.languageId === 'KCL',
        extensions: async ({ editor }) => {
          const [{ linter, lintGutter }, { parseKcl }, { editorDiagnostics }] = await Promise.all([
            import('@codemirror/lint'), import('./runtime.ts'), import('./diagnostics.ts'),
          ])
          return [lintGutter(), linter(async (view) => {
            const text = view.state.doc.toString()
            try {
              const { issues } = await parseKcl(text, editor.signal)
              return editorDiagnostics(text, issues)
            } catch (error) {
              if (editor.signal.aborted) return []
              const message = error instanceof Error ? error.message : String(error)
              return [{ from: 0, to: 0, severity: 'error', message: `KCL parser: ${message}` }]
            }
          }, { delay: 450 })]
        },
      }),
    ],
  }),
})
