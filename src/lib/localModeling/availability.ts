export function localMiniEnabled(desktop: boolean): boolean {
  const setting = import.meta.env.VITE_LOCAL_MINI_ENABLED
  if (setting === 'false') return false
  if (desktop)
    return import.meta.env.MODE !== 'production' || setting === 'true'
  if (import.meta.env.VERCEL_ENV === 'preview') return true
  return (
    import.meta.env.VERCEL_ENV === 'production' &&
    setting === 'true' &&
    !!import.meta.env.VITE_LOCAL_MODEL_ASSET_PATH
  )
}
