import {
  isProjectLibrarySettings,
  projectLibrarySettingsFromSerialized,
  projectLibrarySettingsToSerialized,
  type ProjectLibrarySetting,
} from '@src/lib/projectLibraries'
import type { ExtensionSettingsContribution } from '@src/lib/settings/extensionSettings'
import { Setting } from '@src/lib/settings/Setting'
import { Suspense, lazy } from 'react'

const ProjectLibrariesSetting = lazy(() =>
  import('@src/lib/projectLibraries/settings/ProjectLibrariesSetting').then(
    (module) => ({
      default: module.ProjectLibrariesSetting,
    })
  )
)

export const projectLibrariesSettingsContribution: ExtensionSettingsContribution =
  {
    app: {
      libraries: {
        createSetting: () =>
          new Setting<ProjectLibrarySetting[]>({
            defaultValue: [],
            title: 'Local Libraries',
            feedback: 'Updated project libraries.',
            description: 'Folders on this computer shown as libraries on Home.',
            hideOnPlatform: 'web',
            hideOnLevel: 'project',
            validate: isProjectLibrarySettings,
            Component: (props) => (
              <Suspense fallback={null}>
                <ProjectLibrariesSetting {...props} />
              </Suspense>
            ),
          }),
        userToml: {
          sectionKey: 'app',
          tomlKey: 'libraries',
          fromToml: projectLibrarySettingsFromSerialized,
          toToml: (value) =>
            isProjectLibrarySettings(value)
              ? projectLibrarySettingsToSerialized(value)
              : undefined,
        },
      },
    },
  }
