# Plugin authoring checks

Studio checks source without running it. Only an explicit preview starts the controller and view. The preview executor observes interactions. Builder checks the controls that Studio actually renders.

```mermaid
flowchart TD
    A[Plugin source] --> B[Language server]
    A --> C[Plugin executor]
    C --> D[Isolated preview]
    D --> E[Plugin Builder]
    B -->|Static diagnostics| F[Plugin diagnostics]
    C -->|Runtime diagnostics| F
    E -->|Design diagnostics| F
    F --> G[Text Editor]
    F --> H[Builder checks]
    F --> I[ZooKeeper]
    F --> J[Core plugin CI]
```

The diagram shows the intended consumers. Each uses the findings it can verify in its own context. A source finding has a document range. A rendered finding belongs to the current preview and can disappear on the next interaction. Discard results when their source revision changes.

## Trust and ownership

[Studio owns the rules](quality.ts). Suggestions never confer permissions. Studio checks the installed snapshot and its grants even when the author ignores all diagnostics. A plugin that can inspect geometry locally must never gain the ability to transmit it as a consequence. Keep geometry, runtime values, exception text and screenshots out of automated feedback. See [Keeping design data local](../../dev-docs/adr/0002-personal-contributions-and-authority.md#keeping-design-data-local).

A personal plugin can choose its own appearance. Reserve fixed colors for meaningful content such as physical materials. Let Studio style controls. Test with a narrow Area, both themes and keyboard focus.

## Try the planner on web or desktop

Sign in to Studio, add the [planner files](../../../scripts/laser-builder/README.md#try-the-laser-planner) to a project and enable **Personal Plugins** in **Settings → Plugins**. Open the planner's `.zds.ts` file first. Builder reads the dependency graph and provides the language worker with those modules. Ordinary sibling files stay outside the graph.

1. Add `export function spread() { repack(12) }` to the controller. In the view type `actions.` inside a JSX expression. Completion should offer `spread` before a rebuild. Press F12 on the action name to open its definition.
2. Add `<button style={{ color: '#222222' }} onClick={actions.spread}>Spread</button>` to the header. **Checks** flags the fixed color. In Dark mode, building the preview also flags poor contrast.
3. Choose **Inherit Studio colors**. The edit is undoable. Rebuild and try **Spread**. Change the Studio theme with the preview running. The sheet and controls should change color while the gap stays at 12 mm.
4. A new build replaces the old worker. Stop, project closure and account changes withdraw live observations. A source edit hides the old preview's findings until the next build.

The [language worker](language.worker.ts) checks TypeScript against an in-memory subset of the standard library, the SDK and a virtual controller declaration. It does not run the plugin, resolve arbitrary dependencies or read project storage. The [LSP client](../lsp/workspace.ts) owns document versions. The plugin connection accepts cross-file navigation only for a known module in the active opening.

The [host renderer](preview/desktop.tsx) accepts a bounded control tree from the isolated view. It observes failed previews and measures round-trip interaction time. The 250 ms warning includes scheduling and message overhead. [Mounted checks](previewChecks.ts) inspect opaque control foregrounds and backgrounds, accessible labels and horizontal overflow. They do not evaluate every pixel, canvas, CSS state or keyboard path.

## ZooKeeper

When the user sends a prompt, Studio supplies authoring guidance and static checks for the active plugin source. For a module, keep its Builder open. The preview checkbox opts the current file into including the displayed preview checks in prompts for that result. Rebuilding or switching files clears the choice. Only known rule IDs and fixed Studio messages enter this feedback. Ordinary prompt attachments follow the existing conversation settings. No check starts a conversation, grants access or installs a plugin.

## Core review

The [core unit test](coreQuality.test.ts) discovers plugins registered with `createZdsPlugin` in the application's concern and plugin directories. It checks JSX, plugin entries and screen CSS for the static cases covered by the rules. Fixed print colors are intentional. Core reviewers still need to exercise live themes, focus and resizing. The test does not run a guest or send a request.
