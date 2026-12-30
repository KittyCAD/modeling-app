# Zoo Play in Zoo Design Studio

Open a writable local project in Zoo Design Studio and select **Design → Play**. New projects start with a blank game. To try the standalone example, run `npm run playground` and open the URL it prints.

On Windows, if you already have a **Pinewater Lake** project under `Documents\Zoo`, double-click **Zoo Design Studio - Play.cmd** after building the desktop app. The launcher opens the project in this checkout's **Play** workspace. It leaves the installed app's URL handler alone.

Local development builds share a ZDS profile. If the old variant is running, finish any edits and close it before launching this build. Otherwise the running process may handle the request. Use your normal Zoo sign-in if prompted.

## Working in Pinewater Lake

- Switch the area from **Play** to **Modeling** using the area picker. Choose **Design → Play** to switch back. The workspace picker next to the project name can also restore your Design layout.
- Click the lake to look around. Walk with WASD and press Tab for chat. Press **O** or click **Outfit** to switch between Ranger and Dockside.
- When signed in to Zoo, Play starts with hosted Zookeeper. Each hosted message, queued follow-up or retry can use Zoo credits or incur charges. The ZDS header shows estimated usage. Open **Zookeeper connection** beside chat for **Usage and billing**, Codex or local commands. Your choice lasts for this Play session, including trips through portals.
- In Moonvale, collect the Moon Moth on the first island and press **E** in midair for a single boost. In Pocket Rally, tap to steer one lane or hold to cross to the far lane. **Shift** toggles turbo.
- Both agents save game edits to **World history**. KCL requests require confirmation before starting a separate project chat turn.
- **World history** shows revisions for the current game. Moonvale and Pocket Rally have independent histories and chats. Use the back arrow to return to Pinewater.

## Where the work lives

| Work | Location |
| --- | --- |
| Play workspace and ZDS registration | [src/lib/playground/registry](src/lib/playground/registry) |
| Runtime, Zookeeper, tests and project storage | [src/lib/playground](src/lib/playground) |
| Play guide and game API | [Play documentation](src/lib/playground/README.md) |
| Active game, version history and chats | `Documents\Zoo\Pinewater Lake\.zoo\playground\` |
| Portal projects | `portals\moonvale` and `portals\pocket-rally` inside that storage folder |

Use the app to edit the active game. Each game's history lives in its project directory. Rebuilding ZDS leaves existing saves alone.

## Rebuild and test

From PowerShell in this folder, build the desktop app and run the Play and desktop tests.

```powershell
npm run tronb:vite:prod
npm run test:unit -- src/lib/playground src/preload.test.ts src/lib/desktop.test.ts --maxWorkers=2
```

For a clean development setup, follow [the ZDS installation instructions](INSTALL.md) for dependencies and generated assets. Git must be on PATH for game history. The launcher runs [scripts/open-zoo-play.cjs](scripts/open-zoo-play.cjs) against the full ZDS main, preload and renderer bundles.
