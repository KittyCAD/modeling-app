import { homeWorkspace } from '@e2e/playwright/lib/appSetup'
import { throwTronAppMissing } from '@e2e/playwright/lib/electron-helpers'
import { expect, test } from '@e2e/playwright/zoo-test'

test.describe('Authentication tests', { tag: '@desktop' }, () => {
  test(`The user can sign out and back in`, async ({
    page,
    homePage,
    signInPage,
    toolbar,
    tronApp,
  }) => {
    if (!tronApp) throwTronAppMissing()

    await page.setBodyDimensions({ width: 1000, height: 500 })
    await homeWorkspace(page).waitFor()

    // Sign-out replaces the current entry. Visit Libraries so Back targets
    // Home in this renderer instead of reloading Electron's startup document.
    await homePage.projectsLoaded()
    await homePage.expectIsCurrentPage()

    await test.step('Click on sign out and expect sign in page', async () => {
      await toolbar.userSidebarButton.click()
      await toolbar.signOutButton.click()
      await expect(signInPage.signInButton).toBeVisible()
    })

    await test.step('Click on sign in and cancel, click again and expect different code', async () => {
      await signInPage.signInButton.click()
      await expect(signInPage.userCode).toBeVisible()
      const firstUserCode = await signInPage.userCode.textContent()
      await signInPage.cancelSignInButton.click()
      await expect(signInPage.signInButton).toBeVisible()

      await signInPage.signInButton.click()
      await expect(signInPage.userCode).toBeVisible()
      const secondUserCode = await signInPage.userCode.textContent()
      expect(secondUserCode).not.toEqual(firstUserCode)
      await signInPage.cancelSignInButton.click()
    })

    await test.step('Press Back and stay signed out', async () => {
      await page.goBack()
      await expect(homeWorkspace(page)).not.toBeVisible()
      await expect(signInPage.signInButton).toBeVisible()
    })

    await test.step('Sign in, activate, and expect home page', async () => {
      await signInPage.signInButton.click()
      await expect(signInPage.userCode).toBeVisible()
      const userCode = await signInPage.userCode.textContent()
      expect(userCode).not.toBeNull()
      await signInPage.verifyAndConfirmAuth(userCode!)

      // Longer timeout than usual here for the wait on home page
      await expect(homeWorkspace(page)).toBeVisible({ timeout: 10000 })
    })

    await test.step('Click on sign out and expect sign in page', async () => {
      await toolbar.userSidebarButton.click()
      await toolbar.signOutButton.click()
      await expect(signInPage.signInButton).toBeVisible()
    })
  })
})
