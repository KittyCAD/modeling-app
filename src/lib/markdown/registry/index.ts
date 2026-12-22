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
import { factory, contribute, type InputOf } from 'plankton'

import { resolveProjectTextLink } from '@src/lib/markdown/projectLinks'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { selectedTab } from '@src/lib/workspaces/tabs'
import { observeService } from '@src/registry/inputs'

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
    tabs: observeService(workspaceTabsService),
  },
  create: ({ executors, tabs }) => {
    function followProjectLink(src: string | undefined, href: string) {
      const store = tabs.current.peek()
      const tab = store && selectedTab(store)
      const openFile = store?.selection.peek()?.openFile
      if (
        !tab ||
        tab.scope === 'global' ||
        tab.opening.signal.aborted ||
        !openFile
      )
        return false
      const path = resolveProjectTextLink(
        src,
        href,
        tab.opening.project.peek().contents
      )
      if (!path) return false
      openFile(path, { workspace: 'code' })
      return true
    }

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
          followProjectLink,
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

export default extension
