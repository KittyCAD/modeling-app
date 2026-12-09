import {
  closeOnboardingModalIfPresent,
  waitForAuthentication,
} from '@e2e/playwright/lib/appSetup'
import type { Locator, Page } from '@playwright/test'
import { expect } from '@playwright/test'
import { goToHomePageFromModeling } from '@e2e/playwright/lib/projectSupport'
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

  projectSection!: Locator
  projectCard!: Locator
  projectCardTitle!: Locator
  projectCardFile!: Locator
  projectCardFolder!: Locator
  projectButtonNew!: Locator
  projectButtonContinue!: Locator
  projectTextName!: Locator
  sortByDateBtn!: Locator
  sortByNameBtn!: Locator
  appHeader!: Locator
  tutorialBtn!: Locator

  constructor(page: Page) {
    this.page = page

    this.projectSection = this.page.getByTestId('home-section')

    this.projectCard = this.page.getByTestId('project-link')
    this.projectCardTitle = this.page.getByTestId('project-title')
    this.projectCardFile = this.page.getByTestId('project-file-count')
    this.projectCardFolder = this.page.getByTestId('project-folder-count')

    this.projectButtonNew = this.page.getByTestId('home-new-file')
    this.projectTextName = this.page.getByTestId('cmd-bar-arg-value')
    this.projectButtonContinue = this.page.getByRole('button', {
      name: 'Continue',
    })

    this.sortByDateBtn = this.page.getByTestId('home-sort-by-modified')
    this.sortByNameBtn = this.page.getByTestId('home-sort-by-name')
    this.appHeader = this.page.getByTestId('app-header')
    this.tutorialBtn = this.page.getByTestId('home-tutorial-button')
  }

  private _serialiseSortBy = async (): Promise<
    HomePageState['sortBy'] | null
  > => {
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
    await expect(this.page).toHaveURL(/.*home/)
    await expect(
      this.page.getByTestId('home-header').getByRole('heading', { level: 1 })
    ).toBeVisible()
  }

  waitForAuthentication = () => waitForAuthentication(this.page)

  projectsLoaded = async () => {
    // Library defaults are applied during settings initialization after a reload.
    await this.page.waitForFunction(() =>
      window.app?.settings.actor.getSnapshot().matches('idle')
    )
    const heading = this.page
      .getByTestId('home-header')
      .getByRole('heading', { level: 1 })
    await heading.waitFor({ state: 'visible' })
    if ((await heading.textContent()) === 'Project Libraries') {
      const libraries = await this.page.evaluate(
        () =>
          window.app.settings.actor.getSnapshot().context.app.libraries.current
      )
      const directory = getDefaultDirectoryProjectLibrarySetting(libraries)
      if (directory) {
        await this.page
          .getByRole('link', {
            name: `Open ${directory.title} library`,
            exact: true,
          })
          .click()
        await expect(heading).toHaveText(directory.title)
      }
    }
    const projectLink = this.page.getByTestId('project-link').first()
    const noProjects = this.page.getByTestId('projects-none')
    // Initial listing is I/O readiness; use the configured action budget.
    await projectLink.or(noProjects).first().waitFor({ state: 'visible' })
    // Cached cards can be visible before the current refresh completes.
    await this.page
      .getByRole('button', { name: 'Refresh projects', includeHidden: true })
      .and(this.page.locator('[aria-busy="false"]'))
      .waitFor({ state: 'visible' })
  }

  createAndGoToProject = async (projectTitle = 'untitled') => {
    await this.projectsLoaded()
    await this.projectButtonNew.click()
    await this.projectTextName.fill(projectTitle)
    await this.projectButtonContinue.click()

    // The stream visibility assertion also waits for project navigation.
    await closeOnboardingModalIfPresent(this.page)
  }

  openProject = async (projectTitle: string) => {
    await this.projectsLoaded()
    const projectCard = this.projectCard.filter({
      has: this.page.getByText(projectTitle, { exact: true }),
    })
    await expect(projectCard).toBeEnabled()
    await projectCard.click()
  }

  goToModelingScene = async (name = 'test-project') => {
    await this.createAndGoToProject(name)
    await closeOnboardingModalIfPresent(this.page)
  }

  isNativeFileMenuCreated = async () => {
    await expect(this.appHeader).toHaveAttribute(
      'data-native-file-menu',
      'true'
    )
  }

  goToHomePageFromModeling = () => goToHomePageFromModeling(this.page)
}
