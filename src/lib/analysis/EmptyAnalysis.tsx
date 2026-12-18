import { payments } from '@kittycad/lib'
import { useSignals } from '@preact/signals-react/runtime'
import type { AuthRegistryService } from '@src/lib/auth/registry/contract'
import { createKCClient } from '@src/lib/kcClient'
import { openExternalBrowserIfDesktop } from '@src/lib/openWindow'
import { withSiteBaseURL } from '@src/lib/withBaseURL'
import { useEffect, useId, useState } from 'react'
import styles from './Analysis.module.css'

export type AccessProps = {
  auth?: Pick<
    AuthRegistryService,
    'isLoggedIn' | 'user' | 'token' | 'organization'
  >
}

type GuidanceProps = AccessProps & { saved?: boolean; revision?: number }

export function SimulationAccess({ auth, revision, saved }: GuidanceProps) {
  useSignals()
  const user = auth?.isLoggedIn.value && auth.user.value
  const organization = auth?.organization
  const org = organization?.current.value
  const member = org && org.role !== 'admin'
  const fallback = saved ? null : (
    <p className="text-xs text-2">New simulations require Pro or higher.</p>
  )
  if (!user || !auth) {
    return fallback
  }
  return (
    <PlanGuidance
      key={[user.id, org?.id, revision].join(':')}
      token={auth.token.value}
      member={!!member}
      resolvingOrg={
        !!organization?.loading.value || !!organization?.error.value
      }
      saved={saved}
    />
  )
}

function PlanGuidance({
  token,
  member,
  resolvingOrg,
  saved,
}: {
  token: string
  member: boolean
  resolvingOrg: boolean
  saved?: boolean
}) {
  const [tier, setTier] = useState<string>()
  useEffect(() => {
    let request: AbortController | undefined
    function refresh() {
      request?.abort()
      request = new AbortController()
      const { signal } = request
      setTier(undefined)
      const client = createKCClient(token, undefined, {
        signal,
        cache: 'no-store',
      })
      // This endpoint resolves the effective personal or organization plan.
      void payments.get_user_subscription({ client }).then(
        (data) => {
          if (!signal.aborted) {
            setTier(data?.modeling_app?.name)
          }
        },
        () => {
          if (!signal.aborted) {
            setTier(undefined)
          }
        }
      )
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      request?.abort()
      window.removeEventListener('focus', refresh)
    }
  }, [token])
  const lower = tier === 'free' || tier === 'plus'
  if (saved && !lower) {
    return null
  }
  return (
    <p className="m-0 px-3 py-1 text-center text-xs text-2">
      New simulations in Zookeeper require Pro or higher.{' '}
      {lower &&
        !resolvingOrg &&
        (member ? (
          'Ask your organization admin to upgrade to Pro.'
        ) : (
          <a
            className="text-primary underline"
            href={withSiteBaseURL('/account?updatePlan=true')}
            target="_blank"
            rel="noopener noreferrer"
            onClick={openExternalBrowserIfDesktop()}
          >
            Upgrade to Pro
          </a>
        ))}
    </p>
  )
}

export function EmptyAnalysis({
  project,
  ...access
}: AccessProps & { project?: boolean }) {
  return (
    <div className={styles.empty}>
      <Beam />
      <div className="max-w-72">
        <h2 className="mt-0 mb-1 text-base font-semibold text-default">
          {project ? 'No saved simulations yet' : 'Simulation results'}
        </h2>
        <p>
          {project
            ? 'Run simulations in Zookeeper. Reports, plots and 3D results saved in this project will appear here.'
            : 'Open a project to view its saved simulations or start one in Zookeeper.'}
        </p>
      </div>
      {!project && <SimulationAccess {...access} />}
    </div>
  )
}

function Beam() {
  const gradient = useId()
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 174 68"
      className="h-16 w-40 self-center"
    >
      <defs>
        <linearGradient id={gradient}>
          <stop stopColor="#406eff" />
          <stop offset=".33" stopColor="#259fc8" />
          <stop offset=".61" stopColor="#36c8a9" />
          <stop offset=".82" stopColor="#e9c451" />
          <stop offset="1" stopColor="#ef7547" />
        </linearGradient>
      </defs>
      <g fill="none" stroke="currentColor" opacity=".45">
        <path d="M15 5v44m-7-36 7-7m-7 15 7-7m-7 15 7-7m-7 15 7-7m-7 15 7-7" />
        <path d="M17 17H155v16H17" strokeDasharray="4 4" />
      </g>
      <path
        d="M16 17Q85 17 155 47v16Q85 33 16 33Z"
        fill={'url(#' + gradient + ')'}
      />
      <g stroke="#101c33" opacity=".44" fill="none">
        <path d="M16 25Q85 25 155 55" />
        <path
          d={Array.from(
            { length: 17 },
            (_, i) =>
              'M' +
              (16 + (139 * i) / 17) +
              ' ' +
              (17 + 30 * (i / 17) ** 2) +
              'v16'
          ).join(' ')}
        />
      </g>
      <path
        d="M150 5v30m-6-7 6 7 6-7"
        stroke="currentColor"
        strokeWidth="2"
        fill="none"
      />
    </svg>
  )
}
