# Build a personal Studio plugin with Zookeeper

Use this preview with a signed-in development account and a new writable project.
Turn on **Personal Plugins** under **Settings → Plugins** before starting a new
chat. The development Vercel build selects Zookeeper preview 5102. On desktop
or localhost, use **Override Zookeeper** in the command palette and enter
`wss://api.dev.zoo.dev/ws/ml/copilot?pr=5102` in the development environment.
Clear the override after the demo.

## Interactive configurator

Ask Zookeeper for a new personal plugin that lets you configure a motorcycle.
Use a fresh chat. With no supplied catalog, expect an illustrative example.
Zookeeper should save an entry ending in `.zds.ts`, a TypeScript controller
and a React view ending in `.tsx`.

Open the **Plugins** workspace, select the `.zds.ts` file and choose **Build
preview** in Plugin Builder. Change an option and watch the summary update.
Use **Checks** to inspect feedback, and **Rebuild** after an edit.
Preview controls run locally. They do not change the CAD assembly. You can
reopen the saved source, but this type of editor cannot be installed yet.

## Installable command

Ask Zookeeper in a fresh chat.

> Write a personal ZDS plugin called Bolt Circle in bolt-circle.zds.ts. Add
> a Show hole spacing command. For eight equally spaced holes on a 100 mm
> diameter circle, compute the angle and straight-line distance between
> adjacent centers. Show both in one notification with the distance rounded
> to two decimal places. Save it and open installation review.

Review the source and the notification permission in **Plugin Builder**.
If the review does not open, select the saved file in Project Files and choose
the **Plugins** workspace. Choose **Allow & install snapshot**. Open the command
palette and run **Bolt Circle: Show hole spacing**. Expect **45°** and **38.27 mm**.

For a second turn, ask for six holes. Before updating the snapshot, the installed
command still uses eight. After you approve the updated snapshot, expect
**60°** and **50.00 mm**.

The [tested example](src/lib/personalPlugins/examples/bolt-circle.zds.ts) can
also be pasted into a new personal plugin. It does the math inside the plugin
sandbox. It needs only notification access and does not read or edit geometry.
Uninstall it in **Settings → Plugins** after the demo.
