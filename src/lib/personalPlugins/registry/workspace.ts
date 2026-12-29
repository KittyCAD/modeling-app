import bolt from '@src/lib/personalPlugins/examples/bolt.zds.ts?raw'
import fasteners from '@src/lib/personalPlugins/examples/fasteners.zds.ts?raw'
import lineCount from '@src/lib/personalPlugins/examples/line-count.zds.ts?raw'
import { contribute, factory } from 'plankton'
import { defineBooleanExtensionSetting } from '@src/lib/settings/extensionSettings'
import {
  settingsFacet,
  settingsService,
} from '@src/registry/contracts/settings'
import {
  workspaceDefinitionsFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { area, statusBar } from '@src/lib/workspaces/presets'
import type { WorkspaceCandidate } from '@src/lib/workspaces/matching'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { observeService } from '@src/registry/inputs'
import {
  GLOBAL_COMMAND_SCOPES,
  provideCommand,
} from '@src/registry/contracts/commands'
import { deferOperation } from '@src/lib/commands/operation'
import fsZds from '@src/lib/fs-zds'
import { matchesPluginSource } from '@src/lib/personalPlugins/authoring'
import { createBuilderSource } from '@src/lib/personalPlugins/builderSource'
import hello from '@src/lib/personalPlugins/examples/hello.zds.ts?raw'

function preference(title: string, description: string, tomlKey: string) {
  return defineBooleanExtensionSetting({
    defaultValue: true,
    title,
    description,
    commandConfig: { inputType: 'boolean' },
    hideOnLevel: 'project',
    userToml: { sectionKey: 'plugin_authoring', tomlKey },
  })
}

// Settings discovers definitions before optional plugins start.
export const authoringPreferences = contribute(settingsFacet, () => ({
  pluginAuthoring: {
    openPluginWorkspace: preference(
      'Open plugin files in Plugins',
      'Use the Plugins Workspace for .zds.ts and .zds.js files unless you chose another Workspace.',
      'open_workspace'
    ),
    reloadPluginPreview: preference(
      'Reload running previews',
      'Update a running preview when the source compiles successfully.',
      'reload_preview'
    ),
    keepPluginPreview: preference(
      'Keep the last successful preview',
      'Keep the previous preview running when a build fails.',
      'keep_preview'
    ),
  },
}))

const workspace = {
  id: 'personalPlugins',
  label: 'Plugins',
  defaultScope: 'project',
  defaultVersion: 1,
  statusBar,
  layout: {
    kind: 'split',
    id: 'plugin-layout',
    direction: 'horizontal',
    sizes: [20, 80],
    children: [
      area('files', 'project'),
      {
        kind: 'split',
        id: 'authoring',
        direction: 'vertical',
        sizes: [72, 28],
        children: [
          {
            kind: 'split',
            id: 'development',
            direction: 'horizontal',
            sizes: [60, 40],
            children: [
              area('editors.code', 'file'),
              area('personalPlugins.builder', 'file'),
            ],
          },
          area('ttc', 'project', 'ttc', true),
        ],
      },
    ],
  },
} satisfies WorkspaceCandidate['workspace']

/** Only compound plugin suffixes should change the default for a file. */
export function pluginWorkspace(automatic: boolean): WorkspaceCandidate[] {
  return [
    {
      workspace,
      priority: automatic ? 1 : -1,
      matches: ({ tab }) =>
        tab.scope === 'project' &&
        !!tab.file &&
        matchesPluginSource({ src: tab.file }),
    },
    {
      workspace,
      priority: -1,
      matches: ({ tab }) => tab.scope === 'project' && !tab.file,
    },
  ]
}

export const pluginWorkspaceExtension = factory({
  dependencies: {
    tabs: observeService(workspaceTabsService),
    projects: observeService(projectSessionService),
    settings: observeService(settingsService),
  },
  create({ tabs, projects, settings }) {
    function newPlugin(id: string, title: string, template?: string) {
      return provideCommand({
        id,
        name: id,
        displayName: title,
        icon: 'function',
        groupId: 'personalPlugins',
        scopes: GLOBAL_COMMAND_SCOPES,
        needsReview: false,
        get disabled() {
          return (
            !projects.current.value?.currentProject.value?.metadata
              .readWriteAccess || !tabs.current.value?.selection.value?.openFile
          )
        },
        operation: deferOperation(async () => {
          const owner = projects.required()
          const opening = owner.currentSession.peek()
          const selected = tabs.required().selection
          const tab = selected.peek()
          if (
            !opening ||
            opening.signal.aborted ||
            !opening.project.peek().metadata.readWriteAccess ||
            !tab?.openFile
          )
            return new Error('Open a writable project first.')
          const file = 'plugin-' + crypto.randomUUID() + '.zds.ts'
          const path = fsZds.join(opening.project.peek().contents.path, file)
          await opening.files.write(file, template ?? createBuilderSource(file))
          if (opening.signal.aborted) return
          const error = owner.applyFileMutation(opening, {
            type: 'created',
            path,
          })
          if (error) return error
          if (
            owner.currentSession.peek() === opening &&
            selected.peek()?.tabId === tab.tabId
          )
            tab.openFile(path, { workspace: workspace.id })
        }),
      })
    }
    return {
      items: [
        contribute(workspaceDefinitionsFacet, () =>
          pluginWorkspace(
            settings.current.value?.current.value.pluginAuthoring
              ?.openPluginWorkspace?.currentSignal.value !== false
          )
        ),
        newPlugin(
          'personalPlugins.lineCount',
          'New personal plugin from Line count example',
          lineCount
        ),
        newPlugin(
          'personalPlugins.fasteners',
          'New personal plugin from Fasteners example',
          fasteners
        ),
        newPlugin(
          'personalPlugins.bolt',
          'New personal plugin from Bolt example',
          bolt
        ),
        newPlugin('personalPlugins.new', 'New personal plugin'),
        newPlugin(
          'personalPlugins.hello',
          'New personal plugin from Hello example',
          hello
        ),
      ],
    }
  },
})
