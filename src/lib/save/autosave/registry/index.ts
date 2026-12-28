import { factory, contribute } from 'plankton'
import { observations as savingObservations } from '@src/lib/save/registry/contract'
import { observations as settingsObservations } from '@src/lib/settings/registry/contract'
import { editorCapabilityFacet } from '@src/lib/editors/registry/contract'
import { editorMatchContext, matchesEditor } from '@src/lib/editors/matching'
import { attachAutosave } from '@src/lib/save/autosave/autosave'
import { autosavePreferences } from '@src/lib/save/autosave/registry/settings'
import { settingsFacet } from '@src/lib/settings/registry/contract'

const extension = factory({
  key: 'save.autosave',
  dependencies: { saving: savingObservations, settings: settingsObservations },
  create: ({ saving, settings }) => ({
    items: [
      contribute(editorCapabilityFacet, () => ({
        id: 'editors.autosave',
        matches: '*' as const,
        setup: (host) => {
          attachAutosave(
            host,
            saving.editorSaveService.required(),
            (editor) => {
              const required = saving.editorAutosavePoliciesFacet.value.some(
                (policy) =>
                  policy.required.value &&
                  matchesEditor(policy.matches, editorMatchContext(editor))
              )
              const setting =
                settings.settingsService.current.value?.current.value.textEditor
                  .autosave?.currentSignal.value
              return required || setting === true
            }
          )
          return undefined
        },
      })),
    ],
  }),
})

export default [
  extension,
  contribute(settingsFacet, () => ({
    textEditor: autosavePreferences,
  })),
]
