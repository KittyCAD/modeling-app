import { cameraMouseDragGuards } from '@src/lib/cameraControls'
import { cameraDragActions } from '@src/lib/cameraDragBindings'
import {
  type KeymapDocumentBinding,
  keymapFacet,
  MODE_MODELING_KEYMAP_SCOPE,
  MODE_SKETCH_SOLVE_KEYMAP_SCOPE,
} from '@src/registry/contracts/keymap'
import { settingsService } from '@src/registry/contracts/settings'
import { observeService } from '@src/registry/inputs'
import { contribute, factory } from 'plankton'

const resetGroup = {
  id: 'camera-drag',
  label: 'Reset camera bindings',
  itemLabel: 'Reset to preset',
}

export const cameraBindingsExtension = factory({
  key: 'camera-bindings',
  dependencies: { settings: observeService(settingsService) },
  create: ({ settings }) => ({
    items: [
      contribute(
        keymapFacet,
        () => {
          const preset =
            settings.current.value?.current.value.modeling.mouseControls
              .currentSignal.value ?? 'Zoo'
          const guards = cameraMouseDragGuards[preset]
          return {
            source: 'Camera preset',
            bindings: cameraDragActions.map<KeymapDocumentBinding>(
              ({ action, command, title }) => ({
                id: command,
                command,
                title,
                keystrokes: guards[action].gestures,
                when: [
                  MODE_MODELING_KEYMAP_SCOPE,
                  MODE_SKETCH_SOLVE_KEYMAP_SCOPE,
                ],
                userBindingCommand: command,
                pointer: {
                  kind: 'drag',
                  resetGroup,
                  matchesDefault:
                    action === 'zoom'
                      ? guards.zoom.dragCallback
                      : guards[action].callback,
                },
              })
            ),
          }
        },
        { key: 'camera-preset-drag-bindings' }
      ),
    ],
  }),
})
