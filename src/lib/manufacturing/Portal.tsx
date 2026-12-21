import {
  getActionButtonClasses,
  type ActionButtonVariant,
} from '@src/components/actionButtonStyles'
import { CustomIcon } from '@src/components/CustomIcon'
import { ActionButton } from '@src/components/ActionButton'
import { useSignals } from '@preact/signals-react/runtime'
import { useState } from 'react'
import { zookeeperQuickPromptService } from '@src/lib/zookeeper/registry/contract'
import { useApp } from '@src/lib/boot'
import {
  foreignImportMessage,
  MultipleSolidsError,
  sameProject,
} from '@src/lib/manufacturing/part'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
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
  const [request, setRequest] = useState<{
    issue: MultipleSolidsError
    sent: boolean
    problem?: string
  }>()
  const chat =
    opening &&
    registry.optional(zookeeperQuickPromptService)?.forProject(opening)
  if (
    !chat ||
    !project ||
    !sameProject(
      { root: project.contents.path, id: project.storage?.projectId },
      issue.project
    )
  )
    return null

  const asked = request?.issue === issue && request.sent

  function helpPrompt() {
    return [
      'How can I get this project ready to submit to Zoo Manufacturing?',
      'ZDS found multiple solid bodies in ' + JSON.stringify(issue.entry) + '.',
      'Review the project and suggest how to prepare one solid body per KCL file while keeping the assembly intact.',
      'Which files and quantities should I select? Ask me if the intended parts are unclear.',
      'Give me a plan only. Do not edit files or submit a job.',
    ].join(' ')
  }

  if (asked && chat.visible)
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
          const problem = asked ? chat.reveal() : chat.ask(helpPrompt())
          setRequest({
            issue,
            problem: problem?.message,
            sent: asked || !problem,
          })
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
