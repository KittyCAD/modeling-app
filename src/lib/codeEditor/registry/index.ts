import { editorPreferences } from '@src/lib/codeEditor/registry/settings'
import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import Tooltip from '@src/components/Tooltip'
import usePlatform from '@src/hooks/usePlatform'
import { getAutomaticallyRenderEnabledFromSettings } from '@src/lib/automaticRendering'
import { defineBooleanExtensionSetting } from '@src/lib/settings/extensionSettings'
import { reportRejection } from '@src/lib/trap'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import {
  findKeymapItemForCommand,
  type KeymapDocument,
  keymapFacet,
  keymapKeystrokesDisplay,
  keymapScopesFacet,
  keymapService,
  MODE_MODELING_KEYMAP_SCOPE,
  MODE_SKETCH_NO_FACE_KEYMAP_SCOPE,
  MODE_SKETCH_SOLVE_KEYMAP_SCOPE,
} from '@src/registry/contracts/keymap'
import {
  projectSession,
  type ExecutingEditor,
} from '@src/registry/contracts/projectSession'
import {
  settingsFacet,
  settingsService,
  type SettingsRegistryService,
} from '@src/lib/settings/registry/contract'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { APP_COMMAND_IDS } from '@src/registry/extensions/commands/appCommands'
import { useSelector } from '@xstate/react'
import { observe, observeService } from '@src/registry/inputs'
import { contribute, factory, type InputOf } from 'plankton'
import { createElement } from 'react'

const RENDER_HOTKEY = 'mod+s'
const CODE_EDITOR_KEYMAP_SOURCE = 'code-editor'
const codeEditorKeymap: KeymapDocument = {
  source: CODE_EDITOR_KEYMAP_SOURCE,
  bindings: [
    {
      id: 'code-editor.render',
      title: 'Render code',
      when: [
        MODE_MODELING_KEYMAP_SCOPE,
        MODE_SKETCH_NO_FACE_KEYMAP_SCOPE,
        MODE_SKETCH_SOLVE_KEYMAP_SCOPE,
      ],
      keystrokes: [RENDER_HOTKEY],
      command: APP_COMMAND_IDS.editor.render,
    },
  ],
}
function RenderButton({
  executionService,
  settings,
  keystrokes,
}: {
  executionService: ExecutingEditor
  settings: SettingsRegistryService
  keystrokes: readonly string[] | undefined
}) {
  useSignals()
  const renderHotkeyLabel = keymapKeystrokesDisplay(keystrokes, usePlatform())
  const automaticallyRenderEnabled = useSelector(settings.actor, (state) =>
    getAutomaticallyRenderEnabledFromSettings(state.context)
  )
  const hasEditsSinceLastExecution =
    executionService.hasEditsSinceLastExecution.value
  if (automaticallyRenderEnabled) return null
  const tooltipText = hasEditsSinceLastExecution ? 'Render' : 'Up to date'
  const iconName = hasEditsSinceLastExecution ? 'play' : 'checkmark'
  const buttonClassName = `flex gap-1 items-center justify-center py-0 px-0.5 m-0 text-primary dark:text-inherit bg-chalkboard-10/80 dark:bg-chalkboard-100/50 hover:bg-chalkboard-10 dark:hover:bg-chalkboard-100 border border-solid border-primary/50 hover:border-primary active:border-primary ${hasEditsSinceLastExecution ? '!border-primary !bg-primary/10 !text-primary dark:!bg-primary/20 dark:!text-primary' : 'disabled:cursor-default disabled:opacity-70 disabled:hover:border-primary/50'}`
  return createElement(
    'span',
    {
      className: 'inline-flex items-center',
    },
    createElement(
      'button',
      {
        type: 'button',
        className: buttonClassName,
        disabled: !hasEditsSinceLastExecution,
        'aria-label': tooltipText,
        onClick: () => {
          executionService.executeCode().catch(reportRejection)
        },
      },
      createElement(CustomIcon, {
        name: iconName,
        className: 'w-5 h-5',
        'aria-hidden': true,
      })
    ),
    createElement(
      Tooltip,
      {
        position: 'bottom-right',
        hoverOnly: true,
        contentClassName: 'text-sm whitespace-nowrap flex items-center gap-3',
      },
      createElement('span', null, tooltipText),
      hasEditsSinceLastExecution && renderHotkeyLabel
        ? createElement(
            'kbd',
            {
              className: 'hotkey tooltip',
            },
            renderHotkeyLabel
          )
        : null
    )
  )
}
const codeEditorSettingsItem = [
  contribute(
    settingsFacet,
    () =>
      ({
        textEditor: {
          automaticallyRender: defineBooleanExtensionSetting({
            defaultValue: true,
            description:
              'Whether the code editor should automatically render changes.',
            hideOnLevel: 'project',
            commandConfig: {
              inputType: 'boolean',
            },
            userToml: {
              sectionKey: 'text_editor',
              tomlKey: 'automatically_render',
            },
          }),
        },
      }) satisfies InputOf<typeof settingsFacet>
  ),
]
const renderHeaderItem = [
  contribute(keymapFacet, () => codeEditorKeymap, {
    key: codeEditorKeymap.source,
  }),
  factory({
    dependencies: {
      project: observeService(projectSession),
      settings: observeService(settingsService),
      keymap: observeService(keymapService),
      scopes: observe(keymapScopesFacet),
    },
    create: ({ project, settings, keymap, scopes }) => {
      function RenderHeaderItem() {
        useSignals()
        const session = project.current.value
        const executionService = session?.executingEditor.value
        const preferences = settings.current.value
        if (!session?.project.value || !executionService || !preferences)
          return null
        const shortcuts = keymap.current.value
        return createElement(RenderButton, {
          executionService,
          settings: preferences,
          keystrokes: shortcuts
            ? findKeymapItemForCommand(
                shortcuts.keymap.value,
                APP_COMMAND_IDS.editor.render,
                shortcuts.getCurrentScopes(),
                scopes.value
              )?.keystrokes
            : [RENDER_HOTKEY],
        })
      }
      return {
        items: [
          contribute(appHeaderEndItemsFacet, () => ({
            id: 'code-editor.render',
            order: 5,
            Component: RenderHeaderItem,
          })),
        ],
      }
    },
  }),
]
const codeEditor = createZdsPlugin({
  id: 'code-editor',
  title: 'Code editor',
  description: 'Code editor settings and behavior.',
  items: [codeEditorSettingsItem, renderHeaderItem],
  defaultSetting: 'core',
})
export default [
  contribute(settingsFacet, () => ({ textEditor: editorPreferences })),
  codeEditor,
]
