/// <reference types="vite/client" />

declare const __APP_VERSION__: string

interface ImportMetaEnv {
  readonly VITE_DEFER_BLANK_ENGINE?: '1'
  readonly VITE_INTERACTION_PERFORMANCE?: '1'
  readonly MODELING_APP_COMMIT_SHA?: string
  readonly VERCEL_ENV?: 'development' | 'preview' | 'production'
}
