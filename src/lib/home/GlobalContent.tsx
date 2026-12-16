import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import { Logo } from '@src/components/Logo'
import { useApp } from '@src/lib/boot'
import { homeProjectEntriesFacet } from '@src/registry/contracts/homeProjects'
import { Link } from 'react-router-dom'
import { recentProjectHref } from '@src/lib/homeProjects/openTarget'
import { newWorkspaceTabHistory } from '@src/lib/workspaces/tabs'
import { PATHS } from '@src/lib/routePaths'

/** Opening a library item from inside a project keeps the working project in its Tab. */
export function LibraryLinks() {
  useSignals()
  const { registry } = useApp()
  const entries = registry.observe(homeProjectEntriesFacet).value
  return (
    <div className="flex h-full flex-col gap-2 overflow-auto p-3 text-sm">
      <Link to={PATHS.HOME} state={newWorkspaceTabHistory}>
        Browse all libraries
      </Link>
      {entries.map((entry) => {
        const href = recentProjectHref(entry)
        return (
          href && (
            <Link
              key={entry.id}
              className="truncate rounded px-2 py-1 hover:bg-3"
              to={href}
              state={newWorkspaceTabHistory}
            >
              {entry.title || entry.name}
            </Link>
          )
        )
      })}
    </div>
  )
}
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

export function ComposerPlaceholder() {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto p-4">
      <div className="m-auto w-full max-w-[34rem]">
        <Logo
          aria-hidden
          className="mx-auto mb-6 h-9 max-w-full text-primary"
        />
        <PreviewPrompt placeholder="What would you like to design?" />
      </div>
    </div>
  )
}

export function PreviewPrompt({ placeholder }: { placeholder: string }) {
  return (
    <>
      <input
        disabled
        aria-label="Zookeeper prompt"
        placeholder={placeholder}
        className="m-0 h-11 w-full cursor-not-allowed rounded-lg border-0 bg-2 px-3 text-sm placeholder:text-2"
      />
      <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-2">
        <span className="text-xs">Preview only</span>
        <div aria-hidden className="ml-auto flex items-center gap-3">
          <CustomIcon name="paperclip" className="h-5 w-5" />
          <svg
            width="20"
            height="20"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
          >
            <rect x="7.5" y="2.5" width="5" height="10" rx="2.5" />
            <path d="M5 10a5 5 0 0 0 10 0M10 15v2.5M7.5 17.5h5" />
          </svg>
          <CustomIcon
            name="arrowUp"
            className="h-8 w-8 rounded-md bg-3 p-1.5"
          />
        </div>
      </div>
    </>
  )
}
