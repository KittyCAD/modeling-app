# Round one • Independent architecture review

Copy the worksheet for each reviewer. Review A, B and C before opening D.
Use only each change and its parent. Avoid later commits, discussion, and the
automated packet until your judgments are recorded. These are squash snapshots.
The scope comes from the commit subject and changed tests.

| Case | Requested outcome | Inspect locally |
| --- | --- | --- |
| A · [#16600](https://github.com/KittyCAD/modeling-app/pull/16600/files) | Keep the selected project tab visible as the window narrows | `git show 4711f61aae` |
| B · [#16294](https://github.com/KittyCAD/modeling-app/pull/16294/files) | Restore article and Back history after a tab switch | `git show 8a62c27344` |
| C · [#16297](https://github.com/KittyCAD/modeling-app/pull/16297/files) | Open Recent Chats in the project's last active Design tab | `git show 7f0c16ab53` |

For each independent decision, identify the smallest change that could have
met the requirement using the parent revision. Mark sound if ownership fits,
limited if a needed capability was missing, bypassing if a sufficient one was
skipped, or uncertain if evidence is missing. A change can close a gap it
encountered. Record both facts. Add rows as needed.

| Case | Decision and owner | Judgment | Parent evidence or missing capability | Change evidence | Who should act, if anyone? |
| --- | --- | --- | --- | --- | --- |
| A | | | | | |
| B | | | | | |
| C | | | | | |
| D | | | | | |

<details>
<summary>Case D • Open after recording A through C</summary>

Review [#17542](https://github.com/KittyCAD/modeling-app/pull/17542/files)
with `git show aadd58327e`. Restore the Studio build while keeping the selected
tab visible. Leave earlier answers unchanged.

</details>

## Compare after recording all four

Open the [sample receipts](receipts.md). Match findings by decision and owner.
First resolve differences among humans, retaining unresolved questions.
For each rule, record supported findings, false alarms, missed findings and
abstentions separately. Identify which source line or constraint changed the
judgment. A sample answer is a hypothesis. These selected cases cannot
estimate accuracy across all PRs.
