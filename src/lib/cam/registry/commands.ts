import { computed, effect, untracked } from '@preact/signals-core'
import { factory } from 'plankton'
import { createViewportFocus } from '@src/lib/cadViewport/commandFocus'
import { actions, type CamControls } from '@src/lib/cam/debug'
import { observeService } from '@src/registry/inputs'
import {
  COMMAND_PALETTE_OPEN_COMMAND_SCOPE,
  observations,
  provideCommand,
  provideCommandScope,
} from '@src/registry/contracts/commands'
import {
  provideKeymapItem,
  keymapService,
  findKeymapItemForCommand,
} from '@src/registry/contracts/keymap'

export const CAM_SCOPE = 'cam.viewport-focused'
export const camCommands = factory({
  key: 'cam-commands',
  dependencies: {
    commands: observations,
    keymap: observeService(keymapService),
  },
  create: ({ commands, keymap }) => {
    const palette = computed(
      () =>
        commands.commandScopeService.current.value?.activeScopes.value.includes(
          COMMAND_PALETTE_OPEN_COMMAND_SCOPE
        ) ?? false
    )
    const focus = createViewportFocus<CamControls>(() => palette.peek())
    const target = () => focus.focused.value?.readScene()
    return {
      exports: {
        attach: focus.attach,
        shortcuts: computed(() => {
          const service = keymap.current.value
          return service
            ? Object.fromEntries(
                actions.map(([action]) => [
                  action,
                  findKeymapItemForCommand(
                    service.keymap.value,
                    'cam.' + action,
                    [CAM_SCOPE],
                    commands.commandScopesFacet.value
                  )?.keystrokes,
                ])
              )
            : {}
        }),
      },
      items: [
        provideCommandScope({
          id: CAM_SCOPE,
          displayName: 'CAM viewport focused',
          priority: 1210,
          userEditable: false,
        }),
        ...actions.flatMap(([action, title, key]) => {
          const id = 'cam.' + action
          return [
            provideCommand({
              id,
              name: id,
              displayName: 'CAM: ' + title,
              groupId: 'cam',
              description: title + ' in the focused CAM view.',
              needsReview: false,
              scopes: [CAM_SCOPE],
              get disabled() {
                return !target()?.available(action)
              },
              onSubmit: () => target()?.run(action),
            }),
            provideKeymapItem({
              id,
              command: id,
              title,
              source: 'CAM',
              when: [CAM_SCOPE],
              keystrokes: ['g', key],
            }),
          ]
        }),
      ],
      start() {
        const stopScope = effect(() => {
          const scopes = commands.commandScopeService.current.value
          if (!scopes || !focus.focused.value) return
          untracked(() => scopes.applyScope(CAM_SCOPE))
          return () => untracked(() => scopes.removeScope(CAM_SCOPE))
        })
        const stopPalette = effect(() => {
          if (!palette.value) untracked(focus.releaseIfOutside)
        })
        return () => {
          stopPalette()
          stopScope()
        }
      },
    }
  },
})
