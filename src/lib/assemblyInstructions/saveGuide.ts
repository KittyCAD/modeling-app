import {
  assemblyGuideEntry,
  type AuthoredGuide,
} from '@src/lib/assemblyInstructions/guidePrompt'
import { ensureDirectory } from '@src/lib/fileSystem/ensureDirectory'
import { assertProjectPathWithoutSymlinks } from '@src/lib/fileSystem/projectPath'
import fsZds from '@src/lib/fs-zds'
import type { ProjectStorage } from '@src/lib/projectSession/storage'

// File paths and JavaScript are generated here. Model-supplied text is serialized only as data.
export async function saveAssemblyGuide(
  storage: ProjectStorage,
  assembly: string,
  guide: AuthoredGuide,
  signal: AbortSignal
) {
  const root = storage.root
  const entry = fsZds.join(root, assemblyGuideEntry)
  const folder = fsZds.dirname(entry)
  const steps = fsZds.join(folder, 'steps')
  await storage.batch(root, async (operations) => {
    signal.throwIfAborted()
    await assertProjectPathWithoutSymlinks(operations, root, steps)
    if (await operations.exists(entry)) return
    await ensureDirectory(operations, folder)
    await ensureDirectory(operations, steps)
    const modules: string[] = []
    const created: string[] = []
    try {
      for (const [i, step] of guide.steps.entries()) {
        signal.throwIfAborted()
        const contents = [
          'export default function render(page) {',
          '  page.heading(' + JSON.stringify(step.title) + ')',
          '  page.text(' + JSON.stringify(step.text) + ')',
          '  page.scene(' + JSON.stringify(step.scene) + ')',
          '}',
          '',
        ].join('\n')
        const path = await operations.createUniqueFile(
          steps,
          { stem: String(i + 1).padStart(2, '0'), extension: '.js' },
          contents
        )
        created.push(path)
        modules.push(
          'import step' +
            (i + 1) +
            ' from ' +
            JSON.stringify('./steps/' + fsZds.basename(path))
        )
      }
      const source = [
        ...modules,
        '',
        'export default function render(page) {',
        '  page.title(' + JSON.stringify(guide.title) + ')',
        '  page.assembly(' + JSON.stringify('../' + assembly) + ')',
        ...modules.map((_, i) => '  step' + (i + 1) + '(page)'),
        '}',
        '',
      ].join('\n')
      signal.throwIfAborted()
      await operations.createFile(entry, source)
    } catch (error) {
      for (const path of created) await operations.remove(path)
      return Promise.reject(error)
    }
  })
}
