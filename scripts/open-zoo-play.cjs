// Local ZDS entry point for the Play workspace. Keep Windows protocol
// registration with the installed copy of Zoo Design Studio.
const { app } = require('electron')
const { existsSync } = require('node:fs')
const { join } = require('node:path')

const lake = process.argv.includes('--pinewater')
const project = join(
  app.getPath('documents'),
  'Zoo',
  lake ? 'Pinewater Lake' : 'Warehouse 01'
)
if (!lake && !existsSync(project)) {
  require('node:child_process').execFileSync(
    'node',
    [join(__dirname, 'warehouse.mjs'), 'create', project],
    { cwd: join(__dirname, '..'), windowsHide: true }
  )
}
if (
  !existsSync(join(project, 'play', 'game.ts')) &&
  !existsSync(join(project, '.zoo', 'playground', 'world.git', 'HEAD'))
) {
  throw new Error('Play project missing at ' + project)
}
app.setAsDefaultProtocolClient = () => false
process.argv[1] =
  'zoo-studio://local/' +
  encodeURIComponent(project.replaceAll('\\', '/')) +
  '?workspace=playground&scope=project'
require('../.vite/build/main.cjs')
