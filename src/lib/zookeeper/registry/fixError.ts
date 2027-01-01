import { diagnosticSources } from '@src/lib/editorProblems/registry/contract'
import { getRelativePathIfContained } from '@src/lib/paths'
import { factory, contribute } from 'plankton'
import { observeService, observe } from '@src/registry/inputs'
import {
  projectBehaviorsFacet,
  zookeeperQuickPromptService,
} from '@src/lib/zookeeper/next/registry/contract'

export const fixError = factory({
  dependencies: {
    diagnostics: observe(diagnosticSources),
    prompts: observeService(zookeeperQuickPromptService),
  },
  create({ diagnostics, prompts }) {
    return {
      items: [
        contribute(projectBehaviorsFacet, () => ({
          id: 'zookeeper.fixError',
          afterPrompt: true,
          label: 'Fix with Zookeeper',
          forProject(opening, chat, active) {
            if (!active || active.editor.readOnly.value) return
            const target = prompts.current.value?.forProject(opening)
            if (!target) return
            const src = active.editor.src.value
            if (!src) return
            const path = getRelativePathIfContained(
              opening.project.value.contents.path,
              src
            )
            if (!path) return
            const report = diagnostics.value(active)
            if (report.kind !== 'text') return
            const error = report.problems.find(
              (problem) => problem.severity === 'error'
            )
            if (!error) return
            return {
              suggestion: {
                target: JSON.stringify([path, error.from, error.message]),
                priority: 80,
              },
              run() {
                if (
                  active.editor.src.peek() !== src ||
                  diagnostics.peek()(active) !== report
                )
                  return
                const problem = target.ask(
                  'Fix the following error in ' +
                    JSON.stringify(path) +
                    ': ' +
                    error.message
                )
                if (problem) chat.error.value = problem.message
              },
            }
          },
        })),
      ],
    }
  },
})
