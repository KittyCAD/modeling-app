# Selection bridges

A selection bridge tells two views how to find each other. For example, Code
and Modeling link automatically when they show the same Editor. Selecting a
face can highlight the KCL that created it without moving the text cursor.

The [link service](./links.ts) tracks which views are connected. Each feature
decides what a selection means. The [KCL bridge](../../kcl/correspondence/bridge.ts)
looks up geometry and source ranges in the current execution’s artifact graph.

## Connect a new pair of views

1. Contribute a definition to `editorSelectionBridgeDefinitions`. Give it a
   unique ID, a source kind, and a target kind. Set `linkSameEditor` to
   `true` if views of the same Editor should connect automatically.
2. Register each view with `editorSelectionEndpointsService.register`. Supply
   its view ID, Editor ID, and kind. Keep the cleanup function and call it
   when the view stops participating.
3. Read `editorSelectionLinksService.connections` to find the pairs for your
   bridge ID. Use `link` to connect a specific pair across Editors. Call the
   returned function to remove that explicit link.

## Choose where a pick goes

Highlights can appear in several views. A pick fills a single dialog field.
If Code is linked to two Modeling scenes, opening a dialog in one scene
doesn't make it the destination. Use `setPickingTarget` to choose one.
Without an explicit choice, `pickingTarget` returns a destination only when
exactly one target is eligible.

Disabling an endpoint temporarily excludes it from routing. Unregistering it
removes its explicit links and destination choices. Removing a bridge
definition clears those choices for every view using that bridge.
