import type { NavigationDecision } from '@src/registry/contracts/router'

/** Confirmation can take time. Recheck every owner before applying any discard. */
type Approval = { current(): boolean; commit(): void }
export interface ProjectSwitchGuard {
  beforeSwitch(
    from: string,
    to: string
  ): Promise<Approval | undefined> | undefined
}

/** A guard that has nothing to protect leaves ordinary navigation synchronous. */
export function prepareProjectSwitch(
  read: () => readonly ProjectSwitchGuard[],
  from: string,
  to: string
): NavigationDecision | undefined {
  const guards = read()
  const approvals: Approval[] = []
  const current = () => {
    const live = read()
    return (
      live.length === guards.length &&
      live.every((guard, i) => guard === guards[i]) &&
      approvals.every((approval) => approval.current())
    )
  }
  function next(index: number): NavigationDecision | undefined {
    for (const guard of guards.slice(index)) {
      index++
      const decision = guard.beforeSwitch(from, to)
      if (!decision) continue
      return decision.then((approval) => {
        if (!approval) return
        approvals.push(approval)
        if (!current()) return
        return next(index)
      })
    }
    if (!approvals.length) return
    return Promise.resolve(() => {
      if (!current()) return false
      for (const approval of approvals) approval.commit()
      return true
    })
  }
  return next(0)
}
