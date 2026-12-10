import { createElement } from 'react'
import { contribute, factory } from 'plankton'
import { editorViewsFacet } from '@src/lib/editors/registry/contract'
import { defineEditorView } from '@src/lib/editors/views'
import { executionContext } from '@src/lib/executors/context'
import {
  executorCapabilityFacet,
  observations as executorObservations,
} from '@src/lib/executors/registry/contract'
import { markdownSlidesCapability } from '@src/lib/markdownSlides/executor'
import {
  ProjectMarkdownFiles,
  projectMarkdownFileInputs,
} from '@src/lib/markdown/ProjectMarkdownFiles'
import { MarkdownSlides } from '@src/lib/markdownSlides/MarkdownSlides'
import { createSlideShortcuts } from '@src/lib/markdownSlides/shortcuts'
import {
  PROJECT_SHELL_FEATURE,
  withProjectShellFeature,
} from '@src/lib/projectSession/next/feature'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { observations as commandObservations } from '@src/registry/contracts/commands'

const pluginId = 'markdown.slides'
const extension = factory({
  dependencies: {
    executors: executorObservations,
    commands: commandObservations,
    files: projectMarkdownFileInputs,
  },
  create: ({ executors, commands, files }) => {
    const shortcuts = createSlideShortcuts(commands.commandScopeService.current)
    const slides = defineEditorView(
      executionContext(
        markdownSlidesCapability,
        () => executors.executorsService.required(),
        () => true
      )
    )({
      id: pluginId,
      label: 'Slides',
      matches: '.md',
      priority: -1,
      Component: ({ context, editor }) =>
        createElement(ProjectMarkdownFiles, {
          editor,
          services: files,
          children: createElement(MarkdownSlides, {
            executor: context.executor,
            shortcutFocus: shortcuts.focus,
          }),
        }),
    })

    return {
      items: [
        contribute(executorCapabilityFacet, () => markdownSlidesCapability),
        contribute(editorViewsFacet, () => slides),
        ...shortcuts.items,
      ],
      start: shortcuts.start,
    }
  },
})

export default createZdsPlugin({
  id: pluginId,
  title: 'Markdown slides',
  description: 'Present Markdown files as slides separated by ---.',
  items: [withProjectShellFeature(extension, pluginId)],
  activationSetting: {
    category: 'plugins',
    settingName: 'markdown-slides',
    title: 'Markdown slides',
    hideOnLevel: 'project',
    hideWithoutFeature: PROJECT_SHELL_FEATURE,
    userToml: { sectionKey: 'plugins', tomlKey: 'markdown-slides' },
  },
})
