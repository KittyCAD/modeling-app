import { SceneFixture } from '@e2e/playwright/fixtures/sceneFixture'
import {
  homeComposerPrompt,
  waitForAuthentication,
} from '@e2e/playwright/lib/appSetup'
import type { Locator, Page } from '@playwright/test'
import { expect } from '@playwright/test'
import {
  createProjectButton,
  goToHomePageFromModeling,
  openLibraryOverview,
} from '@e2e/playwright/lib/projectSupport'
import { getDefaultDirectoryProjectLibrarySetting } from '@src/lib/projectLibraries'

interface ProjectCardState {
  title: string
  fileCount: number
}

interface HomePageState {
  projectCards: ProjectCardState[]
  sortBy: 'last-modified-desc' | 'last-modified-asc' | 'name-asc' | 'name-desc'
}

export class HomePageFixture {
  public page: Page

  projectCard!: Locator
  projectCardTitle!: Locator
  projectCardFile!: Locator
  projectCardFolder!: Locator
  projectButtonNew!: Locator
  projectButtonContinue!: Locator
  projectTextName!: Locator
  sortByDateBtn!: Locator
  sortByNameBtn!: Locator
  sortBySelect!: Locator
  appHeader!: Locator
  constructor(
    page: Page,
    private readonly scene = new SceneFixture(page)
  ) {
    this.page = page

    this.projectCard = this.page.getByTestId('project-link')
    this.projectCardTitle = this.page.getByTestId('project-title')
    this.projectCardFile = this.page.getByTestId('project-file-count')
    this.projectCardFolder = this.page.getByTestId('project-folder-count')

    this.projectButtonNew = createProjectButton(this.page)
    this.projectTextName = this.page.getByTestId('cmd-bar-arg-value')
    this.projectButtonContinue = this.page.getByRole('button', {
      name: 'Continue',
    })

    this.sortByDateBtn = this.page.getByTestId('home-sort-by-modified')
    this.sortByNameBtn = this.page.getByTestId('home-sort-by-name')
    this.sortBySelect = this.page.getByLabel('Sort by', { exact: true })
    this.appHeader = this.page.getByTestId('app-header')
  }

  /** Direction toggle for ListSortControls; label is the next action. */
  get sortDirectionButton() {
    return this.page.getByRole('button', {
      name: /Sort (ascending|descending)/,
    })
  }

  expectSortBy = async (sortBy: HomePageState['sortBy']) => {
    await expect.poll(this._serialiseSortBy).toEqual(sortBy)
  }

  /** Set field and direction via ListSortControls when present. */
  setSortBy = async (sortBy: HomePageState['sortBy']) => {
    const field = sortBy.startsWith('name') ? 'name' : 'recent'
    if ((await this.sortBySelect.inputValue()) !== field) {
      await this.sortBySelect.selectOption(field)
    }
    await expect.poll(this._serialiseSortBy).not.toEqual(null)
    const current = await this._serialiseSortBy()
    if (current === sortBy) return
    // Name and recent invert which arrow means ":desc"; just toggle once.
    if (current && current.endsWith('-desc') !== sortBy.endsWith('-desc')) {
      await this.sortDirectionButton.click()
    }
    await this.expectSortBy(sortBy)
  }

  private _serialiseSortBy = async (): Promise<
    HomePageState['sortBy'] | null
  > => {
    // Workspace Libraries use ListSortControls (select + direction button).
    const listSortSelect = this.page.getByLabel('Sort by', { exact: true })
    if (await listSortSelect.isVisible()) {
      const field = await listSortSelect.inputValue()
      // Button label is the next action, so "Sort descending" means currently ascending.
      const ascending = await this.page
        .getByRole('button', { name: 'Sort descending' })
        .isVisible()
      if (field === 'recent') {
        return ascending ? 'last-modified-asc' : 'last-modified-desc'
      }
      if (field === 'name') {
        // name:desc maps to ascending=true in ListSortControls / HomeHeader.
        return ascending ? 'name-desc' : 'name-asc'
      }
      return null
    }

    const [dateBtnDesc, dateBtnAsc, nameBtnDesc, nameBtnAsc] =
      await Promise.all([
        this.sortByDateBtn.getByLabel('arrow down').isVisible(),
        this.sortByDateBtn.getByLabel('arrow up').isVisible(),
        this.sortByNameBtn.getByLabel('arrow down').isVisible(),
        this.sortByNameBtn.getByLabel('arrow up').isVisible(),
      ])
    if (dateBtnDesc) return 'last-modified-desc'
    if (dateBtnAsc) return 'last-modified-asc'
    if (nameBtnDesc) return 'name-desc'
    if (nameBtnAsc) return 'name-asc'
    return null
  }

  private _serialiseProjectCards = async (): Promise<
    Array<ProjectCardState>
  > => {
    return this.projectCard.evaluateAll((cards) =>
      cards.map((card) => ({
        title:
          card.querySelector('[data-testid="project-title"]')?.textContent ||
          '',
        fileCount: Number(
          card.querySelector('[data-testid="project-file-count"]')?.textContent
        ),
      }))
    )
  }

  /**
   * Date is excluded from expectState, since it changes
   * Maybe there a good sanity check we can do each time?
   */
  expectState = async (expectedState: HomePageState) => {
    await this.projectsLoaded()
    await expect.poll(this._serialiseSortBy).toEqual(expectedState.sortBy)

    if (expectedState.projectCards.length > 0) {
      await expect
        .poll(this._serialiseProjectCards)
        .toEqual(expect.arrayContaining(expectedState.projectCards))
    }
  }

  expectIsCurrentPage = async () => {
    await expect(this.page).toHaveURL(/[?&]library=[^&#]+/)
    await expect(
      this.page.getByTestId('home-header').getByRole('heading', { level: 1 })
    ).toBeVisible()
  }

  waitForAuthentication = () => waitForAuthentication(this.page)

  projectsLoaded = async () => {
    if (
      await this.page.evaluate(
        () => window.electron && !window.app?.auth.isLoggedIn.value
      )
    )
      await this.waitForAuthentication()
    // Library defaults are applied during settings initialization after a reload.
    await this.page.waitForFunction(() =>
      window.app?.settings.actor.getSnapshot().matches('idle')
    )
    const libraries = await this.page.evaluate(
      () =>
        window.app.settings.actor.getSnapshot().context?.app.libraries.current
    )
    const directory = getDefaultDirectoryProjectLibrarySetting(libraries)
    const libraryLink = this.page
      .getByRole('link', {
        name: directory
          ? `Open ${directory.title} library`
          : /^Open .+ library$/,
        exact: Boolean(directory),
      })
      .first()
    // Cloud cards in the overview can appear while the test directory is loading.
    const grid = directory
      ? this.page.locator('body').filter({
          hasNot: this.page.getByTestId('home-header').getByRole('heading', {
            name: 'Project Libraries',
            exact: true,
          }),
        })
      : this.page
    const projects = grid
      .getByTestId('project-link')
      .or(grid.getByTestId('projects-none'))
    const listing = libraryLink.or(projects).first()
    const composer = homeComposerPrompt(this.page)
    await listing.or(composer).first().waitFor({ state: 'visible' })
    if (await composer.isVisible()) {
      await openLibraryOverview(this.page)
      await listing.waitFor({ state: 'visible' })
    }
    // Activate the link in one browser turn in case the grid has already opened.
    await libraryLink.evaluateAll(([link]) => {
      if (link instanceof HTMLAnchorElement) link.click()
    })
    await projects.first().waitFor({ state: 'visible' })
    // Cached cards can be visible before the current refresh completes.
    await this.page
      .getByRole('button', { name: 'Refresh projects', includeHidden: true })
      .and(this.page.locator('[aria-busy="false"]'))
      .waitFor({ state: 'visible' })
  }

  /** Projects seeded through the filesystem require an explicit discovery. */
  findLocalProjects = async () => {
    const find = this.page.getByRole('button', {
      name: 'Find Projects',
      exact: true,
    })
    await find.click()
    await expect(find).toBeEnabled()
    await this.projectsLoaded()
  }

  createAndGoToProject = async (projectTitle = 'untitled') => {
    await this.projectsLoaded()
    await this.projectButtonNew.click()
    await this.projectTextName.fill(projectTitle)
    await this.projectButtonContinue.click()
    await expect(this.page.getByTestId('stream')).toBeVisible({
      timeout: 10_000,
    })
  }

  openProject = async (projectTitle: string) => {
    await this.projectsLoaded()
    const projectCard = this.projectCard.filter({
      has: this.page.getByText(projectTitle, { exact: true }),
    })
    await expect(projectCard).toBeEnabled()
    await projectCard.click()
  }

  /** Use createAndGoToProject instead to observe startup before modeling is ready. */
  goToModelingScene = async (name = 'test-project') => {
    await this.createAndGoToProject(name)
    await this.scene.settled()
  }

  isNativeFileMenuCreated = async () => {
    await expect(this.page.getByTestId('native-file-menu')).toHaveAttribute(
      'data-native-file-menu',
      'true'
    )
  }

  goToHomePageFromModeling = () => goToHomePageFromModeling(this.page)
}
