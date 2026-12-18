import 'vscode-json-languageserver/out/browser/jsonServerMain.js'

// The server defers validation and completions with Node's setImmediate.
// A worker has its own event loop and no native setImmediate in Chromium.
Object.assign(globalThis, {
  // zds-performance-exception: external-protocol -- Provide the JSON language server with the next-task semantics of setImmediate.
  setImmediate: (run: () => void) => setTimeout(run, 0),
})
