import 'vscode-json-languageserver/out/browser/jsonServerMain.js'

// The server defers validation and completions with Node's setImmediate.
// A worker has its own event loop and no native setImmediate in Chromium.
Object.assign(globalThis, {
  setImmediate: (run: () => void) => setTimeout(run, 0),
})
