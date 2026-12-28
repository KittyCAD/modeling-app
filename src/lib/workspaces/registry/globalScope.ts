import type { TabScope } from '@src/lib/workspaces/registry/tabScopes'
import { PATHS } from '@src/lib/navigation/paths'

export const globalScope = {
  id: 'global' as const,
  select: () => PATHS.HOME,
  context: (path) =>
    path === PATHS.HOME || path === PATHS.INDEX
      ? { scope: 'global' }
      : undefined,
} satisfies TabScope<{ scope: 'global' }>
