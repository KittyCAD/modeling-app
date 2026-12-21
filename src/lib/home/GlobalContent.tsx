import { Link } from 'react-router-dom'
import { newWorkspaceTabHistory } from '@src/lib/workspaces/tabs'
import { PATHS } from '@src/lib/routePaths'

export function WelcomeLink() {
  return (
    <Link
      to={PATHS.HOME}
      state={newWorkspaceTabHistory}
      className="grid h-full place-items-center p-2 text-sm"
    >
      Open Home
    </Link>
  )
}
