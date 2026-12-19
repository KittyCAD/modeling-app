import {
  getActionButtonClasses,
  type ActionButtonVariant,
} from '@src/components/actionButtonStyles'
import { CustomIcon } from '@src/components/CustomIcon'
import { ActionButton } from '@src/components/ActionButton'
import { useSignals } from '@preact/signals-react/runtime'
import { useContext, useState } from 'react'
import { ProjectZookeeperContext } from '@src/lib/zookeeper/components/ProjectZookeeperContext'
import { firstPromptKey } from '@src/lib/zookeeper/composerDrafts'
import { composerDraftService } from '@src/lib/zookeeper/registry/drafts'
import { homeComposerPrompts } from '@src/lib/zookeeper/registry/composer'
import { useApp } from '@src/lib/boot'
import {
  foreignImportMessage,
  MultipleSolidsError,
  sameProject,
} from '@src/lib/manufacturing/part'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import { leaves } from '@src/lib/workspaces/layout'
import { workspaceVisibilityService } from '@src/lib/workspaces/registry/visibility'
import { isErr } from '@src/lib/trap'
import { openExternalBrowserIfDesktop } from '@src/lib/openWindow'
import { withSiteBaseURL } from '@src/lib/withBaseURL'
import styles from './Factory.module.css'

export function Portal({
  job,
  variant,
}: {
  job?: string
  variant?: ActionButtonVariant
}) {
  const href = withSiteBaseURL(
    '/account/manufacturing' + (job ? '?job=' + encodeURIComponent(job) : '')
  )
  return (
    <a
      className={
        variant ? getActionButtonClasses({ variant }) : styles.secondary
      }
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={openExternalBrowserIfDesktop(href)}
    >
      {job ? 'View job in Zoo Manufacturing' : 'View Zoo Manufacturing jobs'}{' '}
      <CustomIcon
        name="arrowRight"
        className="h-4 w-4 -rotate-45"
        aria-hidden
      />
    </a>
  )
}

export function UploadPortal() {
  const href = withSiteBaseURL('/manufacturing/portal')
  return (
    <a
      className="text-primary underline"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={openExternalBrowserIfDesktop(href)}
    >
      Zoo Manufacturing web portal
    </a>
  )
}

function revealError(element: HTMLDivElement | null) {
  element?.scrollIntoView({ block: 'nearest' })
}

function SolidHelp({ issue }: { issue: MultipleSolidsError }) {
  useSignals()
  const { registry } = useApp()
  const sessions = registry.optional(projectSessionService)
  const opening = sessions?.currentSession.value
  const project = opening?.project.value
  const context = useContext(ProjectZookeeperContext)
  const controller =
    context && context.opening === opening
      ? context.controller.value
      : undefined
  const conversationId = controller?.currentConversationId.value
  const [request, setRequest] = useState<{
    issue: MultipleSolidsError
    problem?: string
  }>()
  const visibility = registry.optional(workspaceVisibilityService)
  const chat = registry
    .observe(workspaceAreasFacet)
    .value.find((area) => area.scope === 'project' && area.id === 'ttc')
  if (
    !chat ||
    !visibility ||
    !project?.metadata.readWriteAccess ||
    !sameProject(
      { root: project.contents.path, id: project.storage?.projectId },
      issue.project
    )
  )
    return null

  const asked = request?.issue === issue && !request.problem

  function ask() {
    if (
      !context ||
      !controller ||
      context.controller.peek() !== controller ||
      !context.auth.peek()?.isLoggedIn.peek() ||
      controller.projectPath !== project?.contents.path ||
      controller.showManualConnect.peek()
    )
      return 'Connect Zookeeper to this project, then try again.'
    const state = controller.actor.getSnapshot().context
    if (state.abruptlyClosed || state.setupFailed || state.accessDeniedCode)
      return 'Connect Zookeeper to this project, then try again.'
    if (
      controller.currentConversationId.peek() !== conversationId ||
      controller.isClearingChat.peek() ||
      controller.hasPendingWork.peek() ||
      controller.queue.peek().length
    )
      return 'Wait for Zookeeper to finish, then try again.'

    const source =
      context.editor.peek()?.src.peek() ?? controller.activeFilePath?.()
    if (!source || !sessions?.listFiles().some((file) => file.path === source))
      return 'Open a file in this project, then try again.'

    // The first message changes the composer's draft key. Leave unsent text
    // and attachments visible until the user finishes that draft.
    const path = controller.projectPath
    if (
      registry.optional(homeComposerPrompts)?.activeKey.peek() ===
        firstPromptKey(path) &&
      registry
        .optional(composerDraftService)
        ?.current.peek()
        .firstPrompts.peek()
        .some((draft) => draft.projectPath === path)
    )
      return 'Finish your unsent Zookeeper message, then try again.'

    const prompt = [
      'How can I get this project ready to submit to Zoo Manufacturing?',
      'ZDS found multiple solid bodies in ' + JSON.stringify(issue.entry) + '.',
      'Review the project and suggest how to prepare one solid body per KCL file while keeping the assembly intact.',
      'Which files and quantities should I select? Ask me if the intended parts are unclear.',
      'Give me a plan only. Do not edit files or submit a job.',
    ].join(' ')
    const mode = context.settings.peek().current.peek().app.zookeeperMode
    try {
      controller.sendOrQueue(prompt, mode.project ?? mode.user, [])
    } catch {
      return 'Could not ask Zookeeper. Check the project chat and try again.'
    }
  }

  if (asked && visibility.isOpen(chat.id))
    return (
      <p className="m-0 text-sm" role="status">
        Follow the conversation in Zookeeper.
      </p>
    )
  return (
    <>
      <ActionButton
        Element="button"
        type="button"
        variant="secondary"
        size="sm"
        className="self-start"
        onClick={() => {
          if (
            !opening ||
            opening.signal.aborted ||
            sessions?.currentSession.peek() !== opening ||
            !opening.project.peek().metadata.readWriteAccess
          )
            return
          visibility.setOpen(chat, true)
          const workspace = visibility.active.peek()
          const pane =
            workspace &&
            leaves(workspace.get()).find(
              (item) => item.areaId === chat.id && !item.collapsed
            )
          if (pane) workspace.revealPlacement(pane.id)
          if (!asked) setRequest({ issue, problem: ask() })
        }}
      >
        <CustomIcon
          name="sparkles"
          className="size-4 text-ml-green"
          aria-hidden
        />
        {asked ? 'Show Zookeeper' : 'Ask Zookeeper for help'}
      </ActionButton>
      {request?.issue === issue && request.problem && (
        <p className="m-0 text-sm" role="status">
          {request.problem}
        </p>
      )}
    </>
  )
}

export function ModelError({
  issue,
  id,
  className,
  onRetry,
}: {
  issue: string | Error
  id?: string
  className?: string
  onRetry?: () => void
}) {
  if (issue instanceof MultipleSolidsError)
    return (
      <div className={styles.solidWarning} ref={revealError}>
        <div role="alert" id={id} className={styles.solidDescription}>
          <strong className="flex items-center gap-1.5 text-warn-80 dark:text-warn-20">
            <CustomIcon
              name="triangleExclamation"
              className="size-5 shrink-0"
              aria-hidden
            />
            One solid body per part
          </strong>
          <p className="m-0">{issue.message} Hidden solids count.</p>
          <p className="m-0">
            Save each part in its own KCL file, or combine the bodies if they
            form one part.
          </p>
        </div>
        <SolidHelp issue={issue} />
      </div>
    )
  const message = isErr(issue) ? issue.message : issue
  if (onRetry)
    return (
      <div className={styles.solidWarning} ref={revealError}>
        <div role="alert" id={id} className={styles.solidDescription}>
          {message}
        </div>
        <ActionButton
          Element="button"
          type="button"
          variant="secondary"
          size="sm"
          className="self-start"
          onClick={onRetry}
        >
          Retry
        </ActionButton>
      </div>
    )
  return (
    <div role="alert" id={id} className={className} ref={revealError}>
      {message}
      {message === foreignImportMessage && (
        <>
          {' '}
          Upload it to the <UploadPortal />.
        </>
      )}
    </div>
  )
}

export function StepUploadHelp() {
  return (
    <div className="space-y-1 text-2">
      <p className="m-0">
        There’s an even easier option! Upload your STEP files directly to the{' '}
        <UploadPortal />.
      </p>
      <p className="m-0">
        If your STEP file is an unchanged export of a native KCL model, submit
        that KCL model from its project to keep future revisions linked.
      </p>
    </div>
  )
}

export function FileUploadHelp() {
  return (
    <p className="m-0 text-2">
      Add standalone KCL files to a project before submitting. For STEP or STP,
      use the <UploadPortal />.
    </p>
  )
}
