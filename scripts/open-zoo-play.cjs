// Local ZDS entry point for the Play workspace. Keep Windows protocol
// registration with the installed copy of Zoo Design Studio.
const { app } = require('electron')
const { existsSync } = require('node:fs')
const { join } = require('node:path')

const project = join(app.getPath('documents'), 'Zoo', 'Pinewater Lake')
if (!existsSync(join(project, '.zoo', 'playground', 'world.git', 'HEAD'))) {
  throw new Error('Pinewater Lake project missing at ' + project)
}
app.setAsDefaultProtocolClient = () => false
process.argv[1] =
  'zoo-studio://local/' +
  encodeURIComponent(project.replaceAll('\\', '/')) +
  '?workspace=playground&scope=project'
require('../.vite/build/main.cjs')
