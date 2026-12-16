import { createElement } from 'react'
import { defineEditorArea } from '@src/lib/editors/areas'
import { executionContext } from '@src/lib/executors/context'
import { markdown } from '@codemirror/lang-markdown'
import { editorMarkdownHighlight } from '@src/editor/plugins/theme'
import {
  codeEditorsExtensionFacet,
  editorLanguagesFacet,
  workspaceAreasFacet,
} from '@src/lib/editors/registry/contract'
import {
  observations as executorObservations,
  executorCapabilityFacet,
} from '@src/lib/executors/registry/contract'
import { markdownExecutorCapability } from '@src/lib/markdown/executor'
import { MarkdownPreview } from '@src/lib/markdown/MarkdownPreview'
import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
import { factory, contribute, type InputOf } from 'plankton'

import { projectDocumentLinks } from '@src/lib/markdown/projectLinks'

const language = {
  id: 'markdown',
  matches: '.md',
  mediaType: 'text/markdown',
} satisfies InputOf<typeof editorLanguagesFacet>

const editorExtensions = {
  id: 'editors.markdown',
  matches: ({ languageId }) => languageId === 'markdown',
  extensions: [
    markdown(),
    editorMarkdownHighlight.light,
    editorMarkdownHighlight.dark,
  ],
} satisfies InputOf<typeof codeEditorsExtensionFacet>

/** Markdown syntax and parsing stay usable without an installed executor service. */
const extension = factory({
  dependencies: {
    executors: executorObservations,
    links: projectDocumentLinks,
  },
  create: ({ executors, links }) => {
    const preview = defineEditorArea(
      executionContext(
        markdownExecutorCapability,
        () => executors.executorsService.required(),
        () => true
      )
    )({
      id: 'markdown.preview',
      label: 'Markdown',
      icon: 'file',
      matches: '.md',
      Component: ({ context }) =>
        createElement(MarkdownPreview, {
          executor: context.executor,
          followProjectLink: links.follow,
        }),
    })
    return {
      items: [
        contribute(editorLanguagesFacet, () => language),
        contribute(codeEditorsExtensionFacet, () => editorExtensions),
        contribute(executorCapabilityFacet, () => markdownExecutorCapability),
        contribute(workspaceAreasFacet, () => preview),
      ],
    }
  },
})

export default withProjectShellFeature(extension, 'markdown')
