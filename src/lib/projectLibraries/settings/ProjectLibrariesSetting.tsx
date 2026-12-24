import { PATHS } from '@src/lib/navigation/paths'
import {
  DIRECTORY_PROJECT_LIBRARY_TYPE,
  type ProjectLibrarySetting,
} from '@src/lib/projectLibraries'
import { ProjectLibrariesSettingInput } from '@src/lib/projectLibraries/settings/ProjectLibrariesSettingInput'
import type { SettingComponentProps } from '@src/lib/settings/settingsTypes'
import { libraryView } from '@src/lib/workspaces/presets'
import { useMemo } from 'react'
import { Link } from '@src/lib/navigation/NavigationView'

export function ProjectLibrariesSetting({
  value,
  updateValue,
}: Pick<
  SettingComponentProps<ProjectLibrarySetting[]>,
  'value' | 'updateValue'
>) {
  const localLibraries = useMemo(
    () =>
      value.filter(
        (library) => library.type === DIRECTORY_PROJECT_LIBRARY_TYPE
      ),
    [value]
  )

  return (
    <div className="flex flex-col items-start gap-2">
      <ProjectLibrariesSettingInput
        value={localLibraries}
        updateValue={(libraries) =>
          updateValue([
            ...libraries,
            ...value.filter(
              (library) => library.type !== DIRECTORY_PROJECT_LIBRARY_TYPE
            ),
          ])
        }
      />
      <Link
        to={PATHS.HOME + '?workspace=' + libraryView.id}
        className="text-sm text-2 underline"
      >
        Manage other libraries on Home.
      </Link>
    </div>
  )
}
