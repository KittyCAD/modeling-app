import { createElement, lazy } from 'react'
import { contribute, factory } from 'plankton'
import { codexId } from '@src/lib/codex/ipc'
import { diagnosticSources } from '@src/lib/editorProblems/registry/contract'
import { isDesktop } from '@src/lib/isDesktop'
import {
  type ProjectAreaProps,
  type AreaContribution,
  workspaceAreasFacet,
} from '@src/lib/workspaces/registry/contract'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { observe } from '@src/registry/inputs'

const Codex = lazy(() => import('@src/lib/codex/CodexArea'))

const area = factory({
  dependencies: { diagnostics: observe(diagnosticSources) },
  create: ({ diagnostics }) => {
    const lifetime = new AbortController()
    function Component(props: ProjectAreaProps) {
      return createElement(Codex, {
        ...props,
        diagnostics,
        lifetime: lifetime.signal,
      })
    }
    return {
      dispose: () => lifetime.abort(),
      items: [
        contribute(
          workspaceAreasFacet,
          (): AreaContribution => ({
            id: codexId,
            scope: 'project',
            label: 'Codex',
            icon: 'sparkles',
            Component,
          })
        ),
      ],
    }
  },
})

export default createZdsPlugin({
  id: codexId,
  title: 'Codex',
  description:
    'Chat with your local Codex CLI and review KCL changes in a Codex Area.',
  defaultSetting: 'off',
  activationSetting: {
    category: 'plugins',
    settingName: codexId,
    title: 'Codex',
    description: 'Ask Codex about local projects and review suggested edits.',
    hideOnLevel: 'project',
    hideOnPlatform: 'web',
    userToml: { sectionKey: 'plugins', tomlKey: codexId },
  },
  items: isDesktop() ? [area] : [],
})
