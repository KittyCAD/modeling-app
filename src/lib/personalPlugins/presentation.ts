/** Keep approval actions visually distinct from routine controls in Settings. */
export const pluginButton =
  'inline-flex min-h-9 items-center justify-center gap-2 rounded-md border b-4 bg-default px-3 py-2 text-sm font-medium text-default transition-colors hover:bg-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-default'
export const pluginPrimaryButton = `${pluginButton} !border-transparent !bg-primary !text-6 dark:!text-default hover:!bg-primary/90`
export const pluginQuietButton = `${pluginButton} !border-transparent !bg-transparent text-2 hover:!bg-2`
