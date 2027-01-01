# Four sample architecture receipts

Complete the [worksheet](worksheet.md) first. These are provisional assessments
from source and test inspection, revised after a guided review. The reviewer
had seen the observer repair before case D, so this round cannot measure blind agreement.
Intent comes from each linked squash commit. No runtime traces were collected.
The alias counts describe other src/lib concerns referencing changed modules
at the base and head. They do not establish behavioral impact.

## A · [#16600](https://github.com/KittyCAD/modeling-app/commit/4711f61aaea0e5137009348bc1a13be7147d852a) · Keep the selected tab visible

Workspace changed tab scrolling and added a browser test. Other alias matches
were 0 → 0. The change can affect selection, resizing and strip visibility.

### Wins

<details>
<summary>Decisions kept with their owner (1)</summary>

1. **Sound · Workspace** — The old [selection effect](https://github.com/KittyCAD/modeling-app/blob/59b1f48bb38932684e73d125db7f5a52d3050732/src/lib/workspaces/WorkspaceTabs.tsx#L50-L55) scrolled the tab into view. The new [reveal function](https://github.com/KittyCAD/modeling-app/blob/4711f61aaea0e5137009348bc1a13be7147d852a/src/lib/workspaces/WorkspaceTabs.tsx#L54-L70) computes the strip's own scroll offset in the view that owns both DOM references. The tab model stays independent of layout geometry.

</details>

### Costs

<details>
<summary>Available capabilities bypassed (1)</summary>

1. **Bypassing · Resize observation** — The [new hook import](https://github.com/KittyCAD/modeling-app/blob/4711f61aaea0e5137009348bc1a13be7147d852a/src/lib/workspaces/WorkspaceTabs.tsx#L1) and [subscription](https://github.com/KittyCAD/modeling-app/blob/4711f61aaea0e5137009348bc1a13be7147d852a/src/lib/workspaces/WorkspaceTabs.tsx#L71) introduce a package dependency for a single element. The parent already has [observeResize](https://github.com/KittyCAD/modeling-app/blob/59b1f48bb38932684e73d125db7f5a52d3050732/src/lib/observeResize.ts#L1-L21), including frame coalescing and cancellation, and a [scroll viewport consumer](https://github.com/KittyCAD/modeling-app/blob/59b1f48bb38932684e73d125db7f5a52d3050732/src/lib/zookeeper/components/ZookeeperConversation.tsx#L1338-L1348). The layout effect can reveal immediately, observe the mounted strip and return the disposer. The stated requirement does not demand synchronous resize delivery.

</details>

**Investments** — None identified.

**Author** — Keep the offset calculation and use the existing observer.
**Maintainers** — No new observer capability appears necessary.

## B · [#16294](https://github.com/KittyCAD/modeling-app/commit/8a62c2734419d166fa741e7e23eba03c4fa01035) · Preserve Docs history

Docs changed the reader, its registration and tests. Exporting the navigation
type is mechanical. Other alias matches were 0 → 0. Remounts and independent
Docs Areas are the relevant scenarios.

The parent [offered Docs in the Area picker](https://github.com/KittyCAD/modeling-app/blob/010e8cc670061f8616ab0ddac0932ee7c16cfcd9/src/lib/workspaces/README.md#L20).
[Project History](https://github.com/KittyCAD/modeling-app/blob/010e8cc670061f8616ab0ddac0932ee7c16cfcd9/src/lib/projectSession/next/history.ts#L6-L24)
orders edits for an open project. [Workspace history](https://github.com/KittyCAD/modeling-app/blob/010e8cc670061f8616ab0ddac0932ee7c16cfcd9/src/lib/workspaces/README.md#L120)
follows layout edits and Workspace switches. Neither supplies independent
article navigation for two readers in the same Tab.

### Wins

<details>
<summary>Existing extension points reused (1)</summary>

1. **Sound · Docs** — The [component-local history](https://github.com/KittyCAD/modeling-app/blob/010e8cc670061f8616ab0ddac0932ee7c16cfcd9/src/lib/docs/Docs.tsx#L113-L119) could disappear on unmount. Workspace already supplied [placement identity](https://github.com/KittyCAD/modeling-app/blob/010e8cc670061f8616ab0ddac0932ee7c16cfcd9/src/lib/workspaces/registry/contract.ts#L32-L35). Docs now [keys each history by arrangement and Area ID](https://github.com/KittyCAD/modeling-app/blob/8a62c2734419d166fa741e7e23eba03c4fa01035/src/lib/docs/registry/index.ts#L21-L41) and [injects it into the reader](https://github.com/KittyCAD/modeling-app/blob/8a62c2734419d166fa741e7e23eba03c4fa01035/src/lib/docs/registry/index.ts#L63-L70). The [regression test](https://github.com/KittyCAD/modeling-app/blob/8a62c2734419d166fa741e7e23eba03c4fa01035/src/lib/docs/Docs.test.tsx#L289-L321) distinguishes two arrangements and two Areas in one arrangement.

</details>

**Costs and investments** — None identified.

**Author** — No architectural change suggested.
**Maintainers** — Check whether Area IDs can be reused after permanent removal before drawing conclusions about stale history. The remount test leaves that question open.

## C · [#16297](https://github.com/KittyCAD/modeling-app/commit/7f0c16ab53c3089ccf5399056f742352eb98f261) · Return to the last Design tab

Workspace tracks visits. Zookeeper chooses the chat destination and adds a test.
Other alias matches were 12 → 12. Only the chat destination called the new
query in the inspected src/lib snapshot.

**Wins** — None counted separately from the repair.

### Costs

<details>
<summary>Missing capabilities encountered (1)</summary>

1. **Architecture-limited · Tab recency, resolved here** — The [old fallback](https://github.com/KittyCAD/modeling-app/blob/c08d8cd19d6e3d1612345136af9940a5bb33494a/src/lib/zookeeper/registry/chatNavigation.ts#L72-L77) picked the first eligible tab. Workspace exposed [reorderable items and the current ID](https://github.com/KittyCAD/modeling-app/blob/c08d8cd19d6e3d1612345136af9940a5bb33494a/src/lib/workspaces/tabs.ts#L341-L356). After switching projects, neither identifies the previous project's most recent Design tab. Chat alone would have needed its own activation history.

</details>

### Investments

<details>
<summary>Missing capabilities supplied (1)</summary>

1. **Sound · Workspace** — Workspace now [records activation](https://github.com/KittyCAD/modeling-app/blob/7f0c16ab53c3089ccf5399056f742352eb98f261/src/lib/workspaces/tabs.ts#L288-L297), [forgets closed entries](https://github.com/KittyCAD/modeling-app/blob/7f0c16ab53c3089ccf5399056f742352eb98f261/src/lib/workspaces/tabs.ts#L336) and [exposes lastVisit](https://github.com/KittyCAD/modeling-app/blob/7f0c16ab53c3089ccf5399056f742352eb98f261/src/lib/workspaces/tabs.ts#L358-L361). [Chat ranks eligible tabs](https://github.com/KittyCAD/modeling-app/blob/7f0c16ab53c3089ccf5399056f742352eb98f261/src/lib/zookeeper/registry/chatNavigation.ts#L72-L77) without owning another history. The [test](https://github.com/KittyCAD/modeling-app/blob/7f0c16ab53c3089ccf5399056f742352eb98f261/src/lib/zookeeper/registry/chatNavigation.test.ts#L104-L130) exercises reordering and closing tabs.

</details>

**Author** — Chat decides which Design tabs qualify. Consider letting Workspace
supply the most recently visited match via a query such as
`tabs.mostRecent(isEligibleDesignTab)`. The [caller](https://github.com/KittyCAD/modeling-app/blob/7f0c16ab53c3089ccf5399056f742352eb98f261/src/lib/zookeeper/components/useRecentChatNavigation.ts#L93-L101)
reads the result once per action. The [current sort](https://github.com/KittyCAD/modeling-app/blob/7f0c16ab53c3089ccf5399056f742352eb98f261/src/lib/zookeeper/registry/chatNavigation.ts#L74-L76)
requires Chat to know that larger sequence numbers mean more recent visits.

**Maintainers** — Keep visit ordering in Workspace if other consumers need it.
A read-only list of recent tab IDs could also serve live views. This is an
interface refinement. No equivalent ordering API was identified on the base.

## D · [#17542](https://github.com/KittyCAD/modeling-app/commit/aadd58327e8be10efef5337bfd610cc18b25482e) · Restore the build

Only WorkspaceTabs changed. Other alias matches were 0 → 0. The resize
subscription and cleanup changed while the offset calculation stayed in place.
The layout effect synchronizes the mounted strip with the DOM and returns the
observer disposer. It makes no tab selection decisions.

In the [PR](https://github.com/KittyCAD/modeling-app/pull/17542) comparison,
the [base app build failed](https://github.com/KittyCAD/modeling-app/actions/runs/53098942096/job/164430332777)
and the [candidate app build passed](https://github.com/KittyCAD/modeling-app/actions/runs/53098942096/job/164430332769).
This corroborates the repair without counting the build as a second architectural win.

**Wins and costs** — None counted separately from the repair.

### Investments

<details>
<summary>Implementation dependencies removed (1)</summary>

1. **Sound · Workspace** — The [external hook import](https://github.com/KittyCAD/modeling-app/blob/96021df182f9abdc2dc3606d37efc256f79f9027/src/lib/workspaces/WorkspaceTabs.tsx#L1) and [subscription](https://github.com/KittyCAD/modeling-app/blob/96021df182f9abdc2dc3606d37efc256f79f9027/src/lib/workspaces/WorkspaceTabs.tsx#L66-L71) were replaced by [the shared utility import](https://github.com/KittyCAD/modeling-app/blob/aadd58327e8be10efef5337bfd610cc18b25482e/src/lib/workspaces/WorkspaceTabs.tsx#L4) and [layout-effect cleanup](https://github.com/KittyCAD/modeling-app/blob/aadd58327e8be10efef5337bfd610cc18b25482e/src/lib/workspaces/WorkspaceTabs.tsx#L66-L70). The [existing implementation](https://github.com/KittyCAD/modeling-app/blob/96021df182f9abdc2dc3606d37efc256f79f9027/src/lib/observeResize.ts#L1-L21) owns pending frame cancellation. This removes one module dependency from the component. No package manifest changed.

</details>

**Author** — No further architectural change suggested.
**Maintainers** — Compare this repair against A only after recording A independently. The later fix corroborates feasibility but cannot establish what was originally available. Use A's parent for that.

## Resume after round one

Use `$calibrate-architecture-receipt` with this checkpoint. All four cases
were discussed. This was guided practice, with the repair visible early.
The rubric evolved during the exercise and ended at `60c0f7904f`.

| PR | Base → head | Discussion outcome |
| --- | --- | --- |
| #16600 | `59b1f48bb3` → `4711f61aae` | Agreement on bypassing the existing resize utility. |
| #16294 | `010e8cc670` → `8a62c27344` | The reviewer suspected both a gap and a bypass. The initial receipt judged it sound. A placement lifetime gap remains possible. No sufficient alternative was demonstrated. |
| #16297 | `c08d8cd19d` → `7f0c16ab53` | Recency belongs in Workspace. A most-recent-match query could keep ordering rules there too. |
| #17542 | `96021df182` → `aadd58327e` | Agreement on the repair. DOM synchronization and cleanup justify the effect. |

The rubric now asks about inherited divergence, effect responsibilities,
lifetimes keyed by another concern and shared ordering rules. Keep
discoverability feedback outside the tally.

Next, select one unseen merged PR introducing a shared capability or Plankton
extension. Prefer a case that can test whether multiple Areas independently
rebuild state retention. Look for evidence about permanent removal versus
temporary unmounting. Show the change and wait for the reviewer's judgment.
