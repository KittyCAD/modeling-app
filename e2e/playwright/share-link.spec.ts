import { expect, test } from '@e2e/playwright/base-test'
import {
  mockClientErrorReports,
  setup,
  waitForAppLoad,
} from '@e2e/playwright/lib/appSetup'
import { mockCloudStorage } from '@e2e/playwright/lib/cloudStorageFixture'
import { readEditorCode } from '@e2e/playwright/lib/editorTestUtils'
import { openPane } from '@e2e/playwright/lib/paneSupport'

test(
  'legacy file links open the web import review directly',
  { tag: ['@web', '@browsers'] },
  async ({ context, page }, testInfo) => {
    await mockClientErrorReports(context)
    await mockCloudStorage(context, { startEmpty: true })
    await setup(context, page, testInfo, [], { reload: false })

    const code = '@settings(kclVersion = 3.0)\nwidth = 42'
    const query = new URLSearchParams({
      'create-file': 'true',
      'ask-open-desktop': 'true',
      name: 'test',
      code: btoa(code),
      retained: 'a&b=c',
    })
    await page.goto(`/?${query}#details`)
    const submit = page.getByTestId('command-bar-submit')
    await expect(submit).toBeVisible({ timeout: 20_000 })
    await expect(page).toHaveURL('/?retained=a%26b%3Dc#details')
    const projectTab = page
      .getByTestId('cmd-bar-input-tab')
      .filter({ has: page.getByTestId('arg-name-projectname') })
    await expect(projectTab.getByTestId('header-arg-value')).toHaveText(
      'demo-project'
    )

    await submit.click()
    // The import review can open before user settings finish loading.
    await waitForAppLoad(page)
    await openPane(page, 'code')
    await expect.poll(() => readEditorCode(page)).toContain(code)
  }
)
