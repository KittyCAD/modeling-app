import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { signal } from '@preact/signals-core'
import {
  DEFAULT_PROJECT_LIBRARY_ID,
  getDefaultProjectLibrarySettings,
} from '@src/lib/projectLibraries'
import type { ZDSProject } from '@src/lib/projectSession'
import { type ProjectCatalogEntry } from '@src/lib/projectLibraries/registry/catalog'
import { projectLibrariesService } from '@src/lib/projectLibraries/registry/contract'
import { projectLibraryTypesFacet } from '@src/lib/projectLibraries/registry/contract'
import {
  type ProjectSessionService,
  projectSession,
} from '@src/registry/contracts/projectSession'
import {
  type SettingsRegistryService,
  settingsService,
} from '@src/registry/contracts/settings'
import projectLibrariesRegistryService from '@src/lib/projectLibraries/registry/service'
import { contribute, type InputOf, provide, Registry } from 'plankton'
import { describe, expect, it, vi } from 'vitest'
vi.mock('@src/lib/wasm_lib_wrapper', () => ({}))
describe('renaming the open project', () => {
  it.each([false, true])(
    'refreshes metadata after persistence without refreshing a replacement session (switched: %s)',
    async (switched) => {
      const project: ProjectCatalogEntry = {
        id: 'local:/projects/original',
        source: 'local',
        status: 'local',
        libraryIds: [DEFAULT_PROJECT_LIBRARY_ID],
        name: 'original',
        localProjectName: 'original',
        localProjectPath: '/projects/original',
        readWriteAccess: true,
      }
      const current = signal({
        path: project.localProjectPath,
      } as ZDSProject)
      const projects = createProjectSessionService({
        readFile: vi.fn(),
        writeFile: vi.fn(),
      })
      const original = {
        contents: {
          name: 'original',
          path: '/projects/original',
          children: [],
        },
        metadata: {
          title: 'Old title',
          readWriteAccess: true,
          defaultFile: 'part.kcl',
        },
      }
      projects.openProject(original)
      const refreshProject = vi.fn(async () => undefined)
      const gate = Promise.withResolvers<undefined>()
      const rename = vi.fn(async () => {
        await gate.promise
      })
      const registry = new Registry()
      const _projectLibraryTypesContribution: InputOf<
        typeof projectLibraryTypesFacet
      > = {
        type: 'directory',
        title: 'Directory',
        operations: {
          renameProject: {
            run: rename,
          },
        },
      } satisfies InputOf<typeof projectLibraryTypesFacet>
      await registry.configure([
        projectLibrariesRegistryService(async () => {}),
        [
          contribute(
            projectLibraryTypesFacet,
            () => _projectLibraryTypesContribution
          ),
          provide(settingsService, {
            current: signal({
              app: {
                libraries: {
                  current: getDefaultProjectLibrarySettings('/projects'),
                },
              },
            }),
          } as unknown as SettingsRegistryService),
          provide(projectSessionService, projects),
          provide(projectSession, {
            project: current,
            refreshProject,
          } as unknown as ProjectSessionService),
        ],
      ])
      try {
        const renamed = registry
          .required(projectLibrariesService)
          .rename(project, 'New title', {
            notify: false,
          })
        expect(rename).toHaveBeenCalledOnce()
        expect(refreshProject).not.toHaveBeenCalled()
        expect(projects.currentProject.value?.metadata.title).toBe('Old title')
        if (switched) {
          projects.openProject({
            ...original,
            metadata: { ...original.metadata, title: 'Reopened' },
          })
          current.value = {
            path: '/projects/replacement',
          } as ZDSProject
        }
        gate.resolve(undefined)
        await renamed
        expect(projects.currentProject.value?.metadata).toMatchObject({
          title: switched ? 'Reopened' : 'New title',
          defaultFile: 'part.kcl',
        })
        expect(refreshProject).toHaveBeenCalledTimes(switched ? 0 : 1)
      } finally {
        gate.resolve(undefined)
        await registry.dispose()
      }
    }
  )
})
