export const workspaceView = {
  id: 'workspace' as const,
  load: () => import('./view.ts'),
}
