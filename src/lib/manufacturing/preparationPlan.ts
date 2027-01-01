import {
  MultipleSolidsError,
  sameProject,
  stepExtension,
} from '@src/lib/manufacturing/part'
import { pendingPartsOf, type FactoryDraft } from '@src/lib/manufacturing/draft'

/** Only offer a plan for a known KCL issue in this project. The quote can
 * stay open while the user works on another project. */
export function preparationIssue(
  draft: FactoryDraft,
  project: { root: string; id?: string }
) {
  for (const { issue } of pendingPartsOf(draft)) {
    if (
      issue instanceof MultipleSolidsError &&
      !stepExtension.test(issue.entry) &&
      sameProject(project, issue.project)
    )
      return issue.entry
  }
}

export function preparationPlan(entry?: string) {
  return [
    'How can I get this project ready to submit to Zoo Manufacturing?',
    ...(entry
      ? ['ZDS found multiple solid bodies in ' + JSON.stringify(entry) + '.']
      : []),
    'Review the project and suggest how to prepare one solid body per KCL file while keeping the assembly intact.',
    'Which files and quantities should I select? Ask me if the intended parts are unclear.',
    'Give me a plan only. Do not edit files or submit a job.',
  ].join(' ')
}
