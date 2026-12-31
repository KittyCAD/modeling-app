/// <reference types="vite/client" />

declare const __APP_VERSION__: string

interface ImportMetaEnv {
  readonly VITE_INTERACTION_PERFORMANCE?: '1'
  readonly VITE_LOCAL_MODEL_ASSET_PATH?: string
  readonly VITE_LOCAL_MINI_ENABLED?: 'true' | 'false'
  readonly MODELING_APP_COMMIT_SHA?: string
  readonly VERCEL_ENV?: 'development' | 'preview' | 'production'
}
