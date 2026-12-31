# This project's game

Replace the welcome screen in `game.ts` and `game.css` when the player describes a game. Choose the renderer, game loop, controls, camera, characters, audio and UI to suit the request. Update this guide as the game evolves.

Play loads `game.ts` in a private browser frame. Use relative imports of TS, TSX, JS, JSX, CSS and JSON. DOM, Canvas 2D, WebGL, Web Audio, Three.js (`three`), React, `react-dom/client` and `@zoo/humanoid` are available. Keep assets local. There is no external network, npm installation or Node access.

Use `const play = window.playground`. The frame provides a focusable `play.canvas` (#world), `play.hud` (#hud) for DOM content, and `play.projectName`. Size the canvas drawing buffer on resize if you use it. Enable pointer events for interactive HUD content. Call `play.ready()` once after the first draw. Tab toggles Zookeeper chat in the host. Reset any held keys on blur.

## Hub worlds

In a ZDS hub, bring in Zookeeper from the built-in `@zoo/keeper` module. Keep a small project-local `keeper.ts` for her outfit and behavior. Call `createKeeper(scene, 'ranger')` outdoors or `createKeeper(scene, 'workwear')` on the factory floor. Set `root.position.x` and `.z`, then call `animate(seconds, dt, targetVector3, moving, working, floorHeight, 'idle')` on the returned companion each frame. Call `dispose()` on close. World-specific poses, props, chat and history stay with the current project.

## Optional integration

- Before ready, call `play.attach({ view, syncView, execute, visit, pause })` with only the hooks your game needs. Return a small serializable object from `view()` for the agent. Use `play.previousView` at startup and `syncView(state)` at handoff to restore compatible state. `execute(text)` may return a reply for game commands. Provide `pause(paused)` to enable Pause and Resume. Stop simulation, input and game audio while paused.
- Put game help in a root `play.json`, for example `{"controls":["Space jumps."],"travel":[{"id":"roof","label":"Rooftop"}]}`. Travel is optional and calls `visit(id)`. Report the current area via `play.location(label)`. Omit travel for games without destinations.
- A portal can seed a separate game at `portals/<slug>/game.ts`. Call `play.portal(slug, returnView)` to enter and `play.exitPortal()` to return. Each project has its own history and chats.
