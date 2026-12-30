// Run the locally built Electron app with a private sample library. The normal
// test login belongs to Studio. Neither VM receives the environment.
import { homedir } from 'node:os'
import { _electron } from 'playwright'
import { mkdirSync, cpSync, writeFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { once } from 'node:events'

const repo = fileURLToPath(new URL('../../', import.meta.url))
const profile = join(
  homedir(),
  'Library',
  'Application Support',
  'ZDS Entry Workshop'
)
const projects = join(profile, 'Projects')
const home = join(profile, 'home')
if (process.platform !== 'darwin')
  throw Error('This local profile launcher is for macOS.')
if (!process.env.VITE_ZOO_API_TOKEN)
  throw Error('Use the usual Studio development test login.')
mkdirSync(join(projects, 'Plugin workshop'), {
  recursive: true,
  mode: 0o700,
})
mkdirSync(home, { recursive: true, mode: 0o700 })
const settings = join(profile, 'settings.toml')
if (!existsSync(settings)) {
  cpSync(
    new URL('planner/', import.meta.url),
    join(projects, 'Plugin workshop', 'Laser planner'),
    { recursive: true, force: false }
  )
  writeFileSync(join(projects, 'Plugin workshop', 'main.kcl'), '', {
    flag: 'a',
  })
  writeFileSync(
    settings,
    `[settings.app.appearance]
theme = "light"

[[settings.app.libraries]]
path = ${JSON.stringify(projects)}
title = "Projects"
type = "directory"

[settings.plugins]
personalPlugins = true

[settings.project]
directory = ${JSON.stringify(projects)}
`,
    { flag: 'wx' }
  )
}

const app = await _electron.launch({
  cwd: repo,
  args: ['.'],
  env: {
    ...process.env,
    HOME: home,
    CFFIXED_USER_HOME: home,
    NODE_ENV: 'test',
    VITE_ZOO_BASE_DOMAIN: 'dev.zoo.dev',
  },
})
try {
  await app.evaluate(({ app }, path) => {
    app.testProperty.TEST_SETTINGS_FILE_KEY = path
  }, projects)
  const page = await app.firstWindow()
  const win = await app.browserWindow(page)
  await win.evaluate((w) => {
    w.webContents.closeDevTools()
    w.setContentSize(1460, 940)
    w.center()
  })
  await page.reload()
  const welcome = page
    .getByRole('dialog')
    .filter({ hasText: 'Meet the new Zoo Design Studio' })
  await page.addLocatorHandler(welcome, async () => {
    await welcome.getByRole('button', { name: 'Close announcement' }).click()
  })
  await page.getByText('Plugin workshop', { exact: true }).first().dblclick()
  await page.getByText('main.kcl', { exact: true }).first().waitFor()
  const file = page.getByText('laser-planner.zds.ts', { exact: true }).first()
  if (!(await file.isVisible()))
    await page.getByText('Laser planner', { exact: true }).first().click()
  await file.dblclick()
  await page.getByTestId('area-personalPlugins.builder').waitFor()
  await page
    .getByTestId('area-personalPlugins.builder')
    .getByRole('button', { name: /^Files / })
    .waitFor()
  console.log('Laser planner ready in Plugin Builder.')
  await once(app, 'close')
} catch (error) {
  await app.close().catch(() => {})
  throw error
}
