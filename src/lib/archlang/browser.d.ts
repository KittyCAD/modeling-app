// ZDS disables TypeScript's package exports resolution. Vite still resolves the
// public browser entry at runtime.
declare module '@chanmeng666/archlang-3d/browser' {
  export * from '@chanmeng666/archlang-3d/dist/browser'
}
