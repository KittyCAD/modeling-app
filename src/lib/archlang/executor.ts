import { defineExecutorCapability } from '@src/lib/executors/registry/contract'

export const archLangExtension = '.arch'

/** The four views share the compiler result for the same editor snapshot. */
export const archLangExecutorCapability = defineExecutorCapability({
  id: 'archlang.compile',
  matches: archLangExtension,
  execute: async (contents, { signal }) => {
    const { compile, describe, diagnosticToJson, lint } = await import(
      '@chanmeng666/archlang'
    )
    signal.throwIfAborted()

    const compiled = compile(contents, { accessible: true })
    const diagnostics = compiled.diagnostics.slice()
    const facts = compiled.svg ? describe(contents) : undefined
    if (facts?.ok) diagnostics.push(...lint(contents))

    return {
      svg: compiled.svg,
      pages: compiled.pages?.map(({ level, name, svg }) => ({
        level,
        name,
        svg,
      })),
      facts,
      diagnostics: diagnostics.map((diagnostic) =>
        diagnosticToJson(contents, diagnostic)
      ),
    }
  },
})
