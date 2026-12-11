declare module 'virtual:static-contributions' {
  const extensions: readonly import('./workspace/extension-api.ts').WorkspaceExtension[]
  export default extensions
}
