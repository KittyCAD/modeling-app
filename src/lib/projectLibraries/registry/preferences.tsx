import { defineSetting, stored } from '@src/lib/settings/extensionSettings'
import { NIL as uuidNIL } from 'uuid'
import { DEFAULT_PROJECT_NAME, REGEXP_UUIDV4 } from '@src/lib/constants'
import { isDesktop } from '@src/lib/isDesktop'
export const projectLibrariesPreferences = {
  app: {
    projectDirectory: defineSetting<string>(
      {
        defaultValue: '', // gets set async in settingsUtils.ts
        description: 'The directory to save and load projects from.',
        hideOnLevel: 'project',
        hideOnPlatform: 'both',
        validate: (v) =>
          typeof v === 'string' && (v.length > 0 || !isDesktop()),
      },
      stored('project', 'directory', 'string')
    ),
    showAllFiles: defineSetting<boolean>(
      {
        defaultValue: false,
        hideOnLevel: 'project',
        description:
          'Show all project files in the file pane, including dotfiles and configuration files.',
        validate: (v) => typeof v === 'boolean',
      },
      stored('app', 'show_all_files', 'boolean')
    ),
  },
  projects: {
    defaultProjectName: defineSetting<string>(
      {
        defaultValue: DEFAULT_PROJECT_NAME,
        description:
          'The default project name to use when creating a new project.',
        validate: (v) => typeof v === 'string' && v.length > 0,
        commandConfig: {
          inputType: 'string',
          defaultValueFromContext: (context) =>
            context.projects.defaultProjectName.current,
        },
        hideOnLevel: 'project',
        hideOnPlatform: 'web',
      },
      stored('project', 'default_project_name', 'string')
    ),
  },
  meta: {
    id: defineSetting<string>({
      hideOnLevel: 'user',
      hideOnPlatform: 'both',
      defaultValue: uuidNIL,
      description: 'The unique project identifier.',
      // Never allow the user to change the id, only view it.
      validate: (v) => REGEXP_UUIDV4.test(v),
      Component: ({ value }) => {
        return (
          <div className="flex gap-4 p-1 border rounded-sm border-chalkboard-30">
            <input
              className="flex-grow text-xs px-2 bg-chalkboard-30 dark:bg-chalkboard-80 cursor-not-allowed"
              value={value}
              disabled
              data-testid="project-id"
            />
          </div>
        )
      },
    }),
  },
}
