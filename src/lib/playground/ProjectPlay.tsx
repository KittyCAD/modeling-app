import type { ReadonlySignal } from '@preact/signals-core'
import { ActionButton } from '@src/components/ActionButton'
import type {
  PlaygroundBridge,
  WorkshopProjects,
  ZooConnection,
} from '@src/lib/playground/bridge'
import type { KeeperProfile } from '@src/lib/playground/keeperAppearance'
import { lazy, useEffect, useState } from 'react'

const Playground = lazy(() => import('@src/lib/playground/Playground'))

type Props = {
  bridge: PlaygroundBridge
  profile?: ReadonlySignal<KeeperProfile>
  workshop?: WorkshopProjects
  zoo?: ZooConnection
  title?: string
}

export default function ProjectPlay(props: Props) {
  const { projectRoot, openModeling } = props.bridge
  const [state, setState] = useState<
    'checking' | 'missing' | 'ready' | 'error'
  >('checking')
  useEffect(() => {
    if (!projectRoot || !window.electron) return
    let active = true
    void window.electron
      .playgroundCodex({
        type: 'project',
        projectRoot,
        request: { type: 'hasWorld' },
      })
      .then((result) => {
        if (!active) return
        if (!result.ok || result.type !== 'hasWorld') setState('error')
        else setState(result.exists ? 'ready' : 'missing')
      })
      .catch(() => {
        if (active) setState('error')
      })
    return () => {
      active = false
    }
  }, [projectRoot])

  if (projectRoot && state === 'checking') return null
  if (projectRoot && state === 'ready') return <Playground {...props} studio />
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-5 text-center text-sm text-default">
      <p>
        {!projectRoot
          ? 'Play needs a writable local project in the desktop app.'
          : state === 'missing'
            ? 'This project has no Play world.'
            : 'Couldn’t check this project for a Play world.'}
      </p>
      <ActionButton
        Element="button"
        type="button"
        variant="secondary"
        onClick={openModeling}
      >
        Switch to Modeling
      </ActionButton>
    </div>
  )
}
