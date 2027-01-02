# Glossary

## Design Studio

How we refer to the entire application and all its subsystems. You may often see us refer to "modeling app", "the app", or "ZDS", which are all synonymous.

## Top Bar

The element found at the top (yay descriptive names!) of our interfaces. It is used for navigating around the app, managing your user and project information, and sharing.

## Status Bar

The row below the Tabs that shows the current Workspace context and its controls.

### Project status bar

The status bar in a [Tab](#tab) with an open project. When a file is selected, it shows that file’s [diagnostics](#diagnostic), even when an Area is locked to a different file.

### Modeling view status bar

Status and controls for one Modeling view, such as execution, geometry selection, measurement, and file units. It belongs to that view even when several views show the same document.

**Also called:** Modeling footer.

## Home

The interface within Design Studio where users can choose which project to open, and can create new ones. It consists of a Top Bar, Project Browser, and Status Bar.

![Home interface in ZDS](../public/glossary/home.png)

## Project Browser

The Libraries Area on Home lists projects. Opening a project changes the current [Tab’s scope](#tab-scope) to that project. Opening it in a new Tab leaves the original Tab in place.

## Tab

A place in Design Studio that keeps its identity as you change files or switch [Workspaces](#workspace). Each Tab has a [scope](#tab-scope) and can select a resource within it. Two Tabs can share an Editor while keeping different layouts.

## Tab scope

The context a [Tab](#tab) supplies to its Areas. A Global Tab can show Home or a manufacturing job without opening a project. A Project Tab supplies an open project and can select a file within it. The selected file can affect which layouts match. Focusing an Area locked to another file leaves the Tab’s selection alone.

**Search anchors:** [`tabScopeFacet`](lib/workspaces/registry/tabScopes.ts), [`navigationFacet`](lib/workspaces/registry/contract.ts).

## Scope address

A URL path that identifies a [Tab scope](#tab-scope) and its context. Both `/local/:path` and `/project/:id` identify projects. A feature can add another address format for the same scope. The query string can then select a resource, as in `/project/123?file=part.kcl`.

**Search anchors:** [`scopeAddressFacet`](lib/workspaces/registry/scopeAddresses.ts), [Tab scopes and addresses](../docs/app/architecture.md#tab-scopes-and-addresses).

## Visit

The navigation state Zoo can restore from one browser history entry. The shared URL can identify a project, file and open Settings section. The visit also remembers which Tab and Workspace to return to in this browser.

**Search anchors:** [`Visit`](lib/navigation/visit.ts), [`urlPersistenceFacet`](lib/navigation/registry/persistence.ts).

## Launch instruction

A request in a link that Zoo consumes once. For example, a link can open a command and prefill a Zookeeper prompt. Consuming the command leaves the prompt available. Once consumed, neither instruction is part of the saved [visit](#visit).

**Search anchors:** [`launchFacet`](lib/navigation/registry/launch.ts), [`useLaunchRequest`](lib/navigation/routeInputs.ts).

## Workspace

The working interface in a Tab. Each Tab starts with a copy of the saved arrangement for its [Workspace definition](#workspace-definition), or the default if there is no usable saved copy. Resizing Modeling in one Tab leaves other open Tabs alone.

![Workspace interface in ZDS](../public/glossary/workspace.png)

**Search anchors:** `Arrangement` and `createArrangement` in [layout.ts](lib/workspaces/layout.ts).

## Workspace definition

A named preset that supplies a default [Layout](#layout) and rules for when the Workspace is available. A KCL file can match both Modeling and Code. A compatible explicit choice wins, then priority, then registration order.

**Search anchors:** `workspaceDefinitionsFacet` in the [Workspace contract](lib/workspaces/registry/contract.ts), `WorkspaceCandidate` and `resolveWorkspace` in [matching.ts](lib/workspaces/matching.ts).

## Arrange mode

A temporary editing session for one Workspace. Submit saves the draft as one undoable layout change. Cancel restores the arrangement and its prior history.

## Area companion

A status item linked to a specific [Area placement](#area-placement). Selecting it reveals that Area. A launcher can open a floating Area without a placement.

## Layout

A tree of [Splits](#splits) and [Area placements](#area-placement) that describes how a Workspace divides its space. Older layouts also use [Panes](#panes).

## Areas

An Area displays one part of the interface, such as Project Files or [Text Editor](#code-editor). Its scope determines which context it uses. When the user switches files in the same project, Project Files keeps its project and unlocked [Editor-bound Areas](#editor-bound-area) follow the new file.

## Area capability

A task an [Area](#areas) type offers to handle when its requirements are met. For example, Text Editor can help fix a problem in an editable file even when the Workspace has no Text Editor [placement](#area-placement).

**Related:** An [Editor capability](#editor-capability) belongs to the document. An Area capability describes what a user can do through an Area.

## Area placement

One position in a Layout for an Area. Two Code Editors can share the Area type `editors.code` and still collapse independently because each placement has its own ID.

**Search anchors:** `LayoutLeaf.id` and `LayoutLeaf.areaId` in [layout.ts](lib/workspaces/layout.ts).

## Splits

A kind of Layout that consists of two or more Layouts divided, with a draggable boundary between them. Can be horizontal or vertical.

## Panes

A layout type found in older saved configurations. Workspace layouts use Splits that become rails when all their Areas collapse. It consists of a pane control bar and a Split Layout of all active panes.

**Related:** the [Editors pane](#editors-pane) is an [Area](#areas) containing editor tabs. Editor tabs select Editor Area groups within that Area; the Panes Layout toggles which Layout elements are active.

### Pane control bar

An element which contains a row of buttons that allow users to toggle the activity of Panes. It can be on the top, bottom, left, or right side of a Pane Layout.

A Pane Layout selects either the standard control bar, which can include actions, or a control bar supplied by a plugin.

**Related:** a tab strip is a related UI control. An editor tab selects a buffer, while a pane control bar toggles Layout elements. The [Tabs component](../packages/ui-components/src/components/Tabs/Tabs.tsx) provides tab-strip interaction.

## Scene

An Area showing the 3D modeling scene. It contains controls to manipulate the CAD assembly and scene via "point & click" interaction. It houses a toolbar of modeling operations to perform, as well as view orientation controls.

### Toolbar

An element within the Scene that contains buttons to invoke modeling operations. It changes based on the current modeling state, such as being in sketch mode.

### View Controls

A cluster of interface elements within the Scene that help the user orient themselves in the 3D space of the Scene.

## Feature Tree

An Area showing the operations used in the CAD assembly. You can think of it as an editable history of modeling operations you've performed.

## Code Editor

The [Editor-bound Area](#editor-bound-area) where users edit source text, including [KCL](https://zoo.dev/docs/kcl-book/intro.html) and SVG. It can select the location of a [diagnostic](#diagnostic) for editing.

**Also called:** Text Editor in the Area picker and [Fix in](#fix-in) menu.

**Related:** The [Editor](#editor) holds the working text. The [Editors pane](#editors-pane) groups presentations into tabs.

## Zookeeper

An Area housing a chat interface with our AI agent. From it you can ask questions about your project, generate CAD models, request edits, and more.

![Zookeeper](../public/glossary/zookeeper.png)

### Prompt

The message or instruction you send to Zookeeper. Prompts can be questions, requests to generate or edit geometry, or anything else you want the agent to do.

### Response

The message Zookeeper sends back after processing a prompt. Responses can include explanations, questions, or actions taken in the project. Zookeeper may suggest next steps as followup edits to the response.

### Tool

A specific capability Zookeeper can use to do something in Design Studio, like creating geometry, editing a feature, or reading project state.

### Cancel

Stops the current Zookeeper operation. Use this when you don't want the current request to finish.

### Reasoning

The internal process Zookeeper uses to decide what to do. This is not always shown directly, but it influences the response and the actions taken.

## Semantic color role

A visual purpose, such as primary text or a secondary surface, whose color is resolved through the active theme. Components select roles through shared utilities such as `text-default`, `bg-2`, and `b-4`. Background, foreground, and border roles have separate scales.

**Also called:** semantic role; visual role, when discussing color.

**Related:** a palette supplies concrete colors; a theme assigns those colors to roles; a semantic utility selects a role in component styling. The [appearance guide](../docs/design-system/appearance.md) explains how to choose and extend roles.

**Search anchors:** [semanticColors.css](semanticColors.css), [tailwind.config.js](../tailwind.config.js).

## Editor

The working document shared by [Areas](#areas) that display it. An Editor holds text and its undo history or read-only binary data, such as a PNG image.

An Editor can have a file path or remain [unnamed](#unnamed-buffer). It keeps its identity across changes of view and closes with its project or by explicit request. Separate Editors can refer to the same file and retain independent contents.

**Also called:** open editor; editor instance.

**Related:** Multiple [Editor Area groups](#editor-area-group) can display the same document with independent selections. [Text Editor](#code-editor) is one such view.

**Search anchors:** `Editor`, `EditorsService` in the [editors contract](lib/editors/registry/contract.ts).

### Unnamed buffer

An [Editor](#editor) without a source path, shown as Untitled until its first save assigns one. It can hold working text and undo history before a backing file exists, and offers every registered [Editor-bound Area](#editor-bound-area) until naming establishes which Areas match.

## Interactive edit

One user operation, such as dragging a sketch point, that can change an editor's
working document repeatedly before the operation finishes. Committing keeps the
result as one undoable edit; cancellation restores the starting text and its earlier
undo history.

**Avoid:** preview, when referring to this document-editing behavior.

**Related:** [Editor](#editor) owns the working document and undo history.

## Editor Area group

An `EditorAreaGroup` holds the presentations of one Editor that work together. Modeling and Feature Tree share a model in that group. A second group for the same Editor has its own scene and Code selection.

## Code editor extension

A contribution of CodeMirror behavior to each matching Code surface, such as syntax highlighting, keybindings, or selection decorations. Its lifetime is separate from the document behavior supplied by an [Editor capability](#editor-capability).

## Editor-bound Area

An [Area](#areas) that displays an [Editor](#editor). Code and Modeling can display the same document at the same time. Each contribution declares which Editors it matches and binds its resources to an [Editor Area group](#editor-area-group).

**Search anchors:** `workspaceAreasFacet` in the [Workspace contract](lib/workspaces/registry/contract.ts) and `defineEditorArea` in [areas.ts](lib/editors/areas.ts).

## Editor capability

Behavior that applies to a matching [Editor](#editor) independently of how the document is displayed. Saving a document is one example.

**Related:** [Editor](#editor) receives the behavior; [Editor language classification](#editor-language-classification) helps determine applicability; [Editor-bound Area](#editor-bound-area) determines the component displaying the buffer.

**Search anchors:** `EditorCapability`, `editorCapabilityFacet` in the [editors contract](lib/editors/registry/contract.ts); `EditorMatcher` and `matchesEditor` in [matching.ts](lib/editors/matching.ts).

## Diagnostic

An error, warning or informational message about a file. It can identify a range of source text, point into an imported file or apply to the whole file.

**Related:** [Fix in](#fix-in) lets the user choose where to address a diagnostic.

## Fix in

The menu for choosing an [Area](#areas) that can help resolve a file's [diagnostics](#diagnostic). A choice can take the user to the affected text or prepare a request for help in [Zookeeper](#zookeeper).

**Related:** Offering to resolve diagnostics is an [Area capability](#area-capability). An Area can show a diagnostic even when it cannot help resolve it.

## Result freshness

Whether a retained editor computation result corresponds to the editor's current source, contents, and declared dependencies. A stale result can remain available while another computation runs or automatic execution is disabled.

**Related:** [Editor](#editor) supplies the working document; an [Automatic execution policy](#automatic-execution-policy) decides when input changes request another computation.

## Automatic execution policy

A policy that requests editor computations when their inputs change, independently of the executor that owns the work and results. Automatically Render is KCL's user-facing control for this policy.

**Related:** [Result freshness](#result-freshness) describes whether a retained result matches current inputs, independently of whether another computation is requested.

## Editor language classification

The language ID and optional media type associated with an editor. Registered language descriptors infer classification from the source and contents. A caller can explicitly choose a registered language, including for an unnamed buffer, or clear that choice to resume inference.

**Also called:** editor classification, in the editor-service documentation.

**Related:** a filename extension can help infer classification; a media type, also called a MIME type, describes the format; an [Editor-bound Area](#editor-bound-area) is a separate display choice.

**Search anchors:** `EditorClassification`, `EditorsService.setLanguage` in the [editors contract](lib/editors/registry/contract.ts). See [editor-contributions.md](../docs/editor-contributions.md) for matching and explicit language choices.

## Editors pane

The Area that presents open editors as tabs and provides New and Open actions. Each tab represents an Editor Area group. Multiple tabs can display one editor in different Areas. Independent editors for the same source remain supported.

**Also called:** Editors, in the layout label.

**Related:** [Areas](#areas) identifies its role in the [Layout](#layout); [Editor](#editor) supplies each tab's buffer; [Editor-bound Area](#editor-bound-area) supplies its displayed component. The [Panes](#panes) entry describes a separate Layout structure.

**Search anchors:** `EditorsPane` in [EditorsPane.tsx](lib/editors/EditorsPane.tsx), `areaType: 'editors'` in [ProjectView.tsx](lib/projectSession/next/ProjectView.tsx). The shared UI controls are `Tabs`, `TabPicker`, and `EmptyState`; tab strip and popover are useful related search terms. See the [ui-components guide](../packages/ui-components/README.md).

### Editor tab indicator

A contributed status component displayed beside an editor's tab label. The component receives the associated editor and determines what information to show. Contributions can specify their display order.

**Related:** [Editors pane](#editors-pane) renders indicators; [Editor](#editor) supplies their context. An indicator reports information independently of the control used to select an [Editor-bound Area](#editor-bound-area).

**Search anchors:** `EditorTabIndicator`, `editorTabIndicatorValueSpec` in the [editors contract](lib/editors/registry/contract.ts).

## Modeling interaction state

The current activity within a Modeling presentation, such as inspecting a model or editing a sketch. It determines which modeling tools and interactions are available without selecting a different editor presentation mode.

**Related:** [Editor-bound Area](#editor-bound-area) chooses a presentation of the document; a [Sketch editing session](#sketch-editing-session) is a sustained modeling interaction.

## Sketch editing session

A period of editing one selected sketch, including its sketch plane, geometry, constraints, and active sketch tools. Entering or leaving sketch editing changes the modeling interaction state while retaining the same document.


## View selection

Geometry selected in one Modeling view, independently of other views of the same document. It refers to that view's displayed execution.

## Dialog picking session

Temporary ownership of geometry picking by an open command dialog. Picks populate the active selection argument while the underlying view selection stays unchanged; cancelling ends the session.

## Model target

The particular model view and completed execution bound to a command. A new execution invalidates that target and requires binding and picking again.

## Geometry/source correspondence

A relationship between geometry and the source that defines it, generates it, contributes to it, or imports it. Correspondence can be many-to-many and does not itself select geometry or text.

## Correspondence highlighting

A visual indication of geometry/source correspondence that leaves the receiving view's selection and navigation unchanged.

## Selection bridge

A connection between editor views through which an adapter can explain selections or offer compatible command input. Each view retains its own selection; the adapter determines the meaning of the relationship between them.

## Activity

An update about work in Design Studio. The same activity can appear in a conversation and in the Activity Area.

### Interaction

A decision available while work is waiting for an answer. Answering in one place closes the request everywhere.

### Receipt

A record of what happened. Reading a receipt cannot grant permission or restart work.

### Project behavior

An action available in the current project, such as preparing a manufacturing plan. The action can ask the user for input before starting a conversation.

### Composer

The shared input for commands and chat messages. In a conversation, type `/` to search commands. In the global palette, start typing a command name.

### Zookeeper skill

Reusable instructions for a task. In chat, `$metric` refers to a personal skill and `$project:metric` to a skill stored in the project. A behavior can supply files chosen for this invocation. The skill grants no additional permissions.

### STEP conversion

Reconstructing a selected STEP or STP file as editable KCL in a new conversation. The source file stays intact.

## Retained project opening

A project kept open for work that continues after its last Tab closes. For example, a Zookeeper reply can finish editing that project while another project is in view.

## Exchange

A prompt and the activity and answer that follow it. An interrupted exchange can span several pages of conversation history.

## Interrupted exchange

A prompt whose history ends without a final answer or a terminal error. Reconnecting retrieves the history. Resuming asks Zookeeper to continue the work.

## Prompt snapshot

The project files and selection a prompt refers to, including unsaved text in open editors. A queued follow-up gets its own snapshot after the preceding reply finishes writing.

## Migration original

The server's copy of the project files supplied to a KCL migration. Design Studio remembers the request, project and conversation IDs in Personal Resources. A later prompt in the same project retires the restore action, even when sent from another conversation. Restoring replaces the supplied files as one undoable project edit.
