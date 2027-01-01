import type { ComposerShortcut } from '@src/lib/composer/registry/contract'

export function preferredShortcut(
  shortcuts: readonly ComposerShortcut[],
  dismissed: ReadonlyMap<string, string>
) {
  let best:
    | (ComposerShortcut & { target: string; priority: number })
    | undefined
  for (const action of shortcuts) {
    const match = action.suggestion
    if (!match || dismissed.get(action.id) === match.target) continue
    if (!best || match.priority > best.priority) best = { ...action, ...match }
  }
  return best
}
