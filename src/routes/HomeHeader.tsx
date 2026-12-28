import { settingsLink } from '@src/lib/settings/navigation'
import { ListSortControls } from '@src/lib/designAreas/ListSort'
import { libraryListStyles } from '@src/lib/designAreas/libraryListStyles'
import { libraryLink } from '@src/lib/home/libraryLink'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import { MarkdownText } from '@src/components/MarkdownText'
import { ProjectSearchBar } from '@src/components/ProjectSearchBar'
import { RefreshProjectsButton } from '@src/lib/homeProjects/RefreshProjectsButton'
import { isDesktop } from '@src/lib/isDesktop'
import { PATHS } from '@src/lib/navigation/paths'
import {
  DIRECTORY_PROJECT_LIBRARY_TYPE,
  getProjectLibraryDetailsDescription,
  type ProjectLibrary,
} from '@src/lib/projectLibraries'
import { getNextSearchParams, getSortIcon } from '@src/lib/sorting'
import { getProjectLibraryIconName } from '@src/routes/projectLibraryIcons'
import { type HTMLProps, type ReactNode } from 'react'
import { Link } from '@src/lib/navigation/NavigationView'

type ReadWriteProjectState = {
  value: boolean
  error: unknown
}

interface HomeHeaderProps extends HTMLProps<HTMLDivElement> {
  selectLibrary?: (id?: string) => void
  compact?: boolean
  title: string
  onCreateProject?: () => void
  onRefresh?: () => void | Promise<void>
  isRefreshing?: boolean
  library?: ProjectLibrary
  isOverview?: boolean
  showLibraryBackLink?: boolean
  allLibrariesHref?: string
  query?: string
  setQuery: (query: string) => void
  sort: string
  setSearchParams: (params: Record<string, string>) => void
  readWriteProjectDir: ReadWriteProjectState
  projectSearchKeybinding?: string
  librarySettings?: ReturnType<typeof settingsLink>
  libraryDetails?: ReactNode
  libraryMenu?: ReactNode
  viewControls?: ReactNode
}

export function HomeHeader({
  compact: list = false,
  selectLibrary,
  title,
  onCreateProject,
  onRefresh,
  isRefreshing = false,
  library,
  isOverview = false,
  showLibraryBackLink = false,
  allLibrariesHref = PATHS.HOME,
  query,
  setQuery,
  sort,
  setSearchParams,
  readWriteProjectDir,
  projectSearchKeybinding,
  librarySettings = settingsLink(
    { pathname: PATHS.HOME, search: '' },
    { tab: 'user', target: 'libraries' }
  ),
  libraryDetails,
  libraryMenu,
  viewControls,
  ...rest
}: HomeHeaderProps) {
  const showAll = libraryLink(selectLibrary)

  const isSortByModified = sort?.includes('modified') || !sort || sort === null
  const canManageLocalLibraries = isDesktop()
  const libraryDetailsDescription = library
    ? getProjectLibraryDetailsDescription(library)
    : undefined
  const descriptionMarkdown = library?.presentation?.descriptionMarkdown

  const search = (
    <ProjectSearchBar
      query={query}
      setQuery={setQuery}
      keybinding={projectSearchKeybinding}
    />
  )
  const refresh = onRefresh && (
    <RefreshProjectsButton
      onRefresh={onRefresh}
      refreshing={isRefreshing}
      className={list ? undefined : '!ml-auto'}
    />
  )
  const create = onCreateProject && (
    <ActionButton
      variant="primary"
      size="sm"
      Element="button"
      type="button"
      onClick={onCreateProject}
      className="shrink-0"
      data-library-create
      aria-label="Create project"
      title="Create project"
    >
      <CustomIcon name="plus" aria-hidden="true" />
      <span>Create project</span>
    </ActionButton>
  )

  return (
    <section {...rest}>
      <div
        data-library-header
        className="flex flex-col md:flex-row gap-4 justify-between md:items-center select-none"
      >
        <div className={isOverview ? 'sr-only' : 'flex gap-8 items-center'}>
          <div className="flex flex-col gap-1">
            {library && showLibraryBackLink && (
              <Link
                to={allLibrariesHref}
                onClick={showAll}
                className="inline-flex items-center gap-1 text-sm text-chalkboard-70 underline underline-offset-2 dark:text-chalkboard-30"
              >
                <CustomIcon
                  name="caretLeft"
                  className="h-4 w-4"
                  aria-hidden="true"
                />
                All libraries
              </Link>
            )}
            <div className="flex items-center gap-3">
              {library && (
                <span
                  className="grid h-12 w-12 flex-none place-content-center rounded-sm bg-primary/10 text-primary dark:bg-chalkboard-90 dark:text-chalkboard-20"
                  data-testid="project-library-details-icon"
                >
                  <CustomIcon
                    name={getProjectLibraryIconName(library)}
                    className="h-7 w-7"
                    aria-hidden="true"
                  />
                </span>
              )}
              <h1 className="text-3xl font-bold">{title}</h1>
              {libraryMenu}
            </div>
          </div>
        </div>
        {list ? (
          <div data-library-controls className={libraryListStyles.toolbar}>
            <ListSortControls
              sort={isSortByModified ? 'recent' : 'name'}
              reversed={!!sort && !sort.includes(':desc')}
              onChange={(next, reversed) => {
                const field = next === 'name' ? 'name' : 'modified'
                setSearchParams({ sort_by: reversed ? field : field + ':desc' })
              }}
            />
            <div className="flex flex-1 basis-52 flex-wrap items-center gap-1">
              {search}
              <div className="ml-auto flex flex-wrap items-center justify-end gap-1">
                {refresh}
                {viewControls}
                {create}
              </div>
            </div>
          </div>
        ) : (
          <div
            data-library-controls
            className={`flex flex-col gap-2 sm:flex-row sm:items-center ${
              isOverview ? 'w-full sm:justify-end' : ''
            }`}
          >
            {create}
            {search}
            <div className="flex gap-2 items-center">
              <small>Sort by</small>
              <ActionButton
                variant={isSortByModified ? 'ghost' : 'secondary'}
                size="sm"
                Element="button"
                data-testid="home-sort-by-name"
                aria-pressed={!isSortByModified}
                onClick={() =>
                  setSearchParams(getNextSearchParams(sort, 'name'))
                }
                iconStart={{
                  icon: getSortIcon(sort, 'name'),
                }}
              >
                Name
              </ActionButton>
              <ActionButton
                variant={isSortByModified ? 'secondary' : 'ghost'}
                size="sm"
                Element="button"
                data-testid="home-sort-by-modified"
                aria-pressed={isSortByModified}
                onClick={() =>
                  setSearchParams(getNextSearchParams(sort, 'modified'))
                }
                iconStart={{
                  icon: sort ? getSortIcon(sort, 'modified') : 'arrowDown',
                }}
              >
                Last Modified
              </ActionButton>
              {refresh}
            </div>
          </div>
        )}
      </div>
      {library ? (
        <div data-library-details className="my-4">
          <p className="m-0 break-words text-sm text-chalkboard-80 dark:text-chalkboard-30">
            {libraryDetailsDescription ? `${libraryDetailsDescription} ` : null}
            {canManageLocalLibraries &&
              library.type === DIRECTORY_PROJECT_LIBRARY_TYPE && (
                <span className="whitespace-nowrap">
                  Folder:{' '}
                  <Link
                    data-testid="project-directory-settings-link"
                    {...librarySettings}
                    className="text-chalkboard-90 dark:text-chalkboard-20 underline underline-offset-2"
                  >
                    {library.path}
                  </Link>
                </span>
              )}
            {libraryDetails}
          </p>
          {descriptionMarkdown && (
            <MarkdownText
              as="div"
              text={descriptionMarkdown}
              allowImages={false}
              className="mt-2 overflow-x-auto break-words text-sm text-2 [&_p+p]:mt-2"
            />
          )}
        </div>
      ) : null}
      {!readWriteProjectDir.value && (
        <section>
          <div className="flex items-center select-none">
            <div className="flex gap-8 items-center justify-between grow bg-destroy-80 text-white py-1 px-4 my-2 rounded-sm">
              <p className="">{errorMessage(readWriteProjectDir.error)}</p>
              {canManageLocalLibraries && (
                <Link
                  data-testid="project-directory-settings-link"
                  {...librarySettings}
                  className="py-1 text-white underline underline-offset-2 text-sm"
                >
                  Manage Project Libraries
                </Link>
              )}
            </div>
          </div>
        </section>
      )}
    </section>
  )
}

/** Type narrowing function of unknown error to a string */
function errorMessage(error: unknown): string {
  if (error !== undefined && error instanceof Error) {
    return error.message
  }
  if (error && typeof error === 'object') {
    return JSON.stringify(error)
  }
  if (typeof error === 'string') {
    return error
  }
  return 'Unknown error'
}
