import type { PlayTools } from '@src/lib/playground/agentProtocol'
import type { ZooConnection } from '@src/lib/playground/bridge'
import PlayIcon from '@src/lib/playground/PlayIcon'
import type { PlayAgent, useKeeper } from '@src/lib/playground/useKeeper'
import type { Activity } from '@src/lib/playground/workbench'
import { useLayoutEffect, useRef } from 'react'
import css from './Playground.module.css'

const titles = {
  travel: 'Travel',
  help: 'Controls',
  objects: 'Objects',
  agent: 'Zookeeper',
  versions: 'World history',
}

export type Menu = keyof typeof titles

type Props = {
  zoo?: ZooConnection
  selectAgent: (agent: PlayAgent) => void
  destination?: string
  menu: Menu
  keeper: ReturnType<typeof useKeeper>
  location: string
  activity: Activity
  close: () => void
  tools: PlayTools
  travel: (place: string) => void
  choose: (index: number) => void
  undo: () => void
  fullscreen: () => void
}

export default function PlaygroundMenu({
  zoo,
  selectAgent,
  menu,
  destination,
  keeper,
  location,
  tools,
  activity,
  close,
  travel,
  choose,
  undo,
  fullscreen,
}: Props) {
  const { hosted } = keeper
  const checking = keeper.codexConnection === 'checking'
  const locked = !!(
    keeper.busy ||
    keeper.queue.length ||
    keeper.review ||
    keeper.chatBusy
  )
  const closeButton = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    closeButton.current?.focus({ preventScroll: true })
  }, [menu])
  return (
    <section className={css.pop} aria-label={titles[menu]} data-hud="menu">
      <header>
        <strong>{titles[menu]}</strong>
        <button
          ref={closeButton}
          type="button"
          onClick={close}
          aria-label="Close menu"
        >
          <PlayIcon name="close" />
        </button>
      </header>
      {menu === 'versions' && keeper.revision && (
        <>
          <p>
            Restore any version as a new revision. Your history stays intact.
          </p>
          {keeper.revision.history.map(({ version, summary }) => (
            <button
              key={version}
              disabled={!!keeper.busy || version === keeper.revision?.version}
              title={'Restore v' + String(version)}
              onClick={() => {
                close()
                void keeper.restore(version)
              }}
            >
              <strong>v{version}</strong> {summary}
            </button>
          ))}
        </>
      )}
      {menu === 'agent' && zoo && (
        <>
          <p>
            Hosted Zookeeper uses your Zoo plan and may incur charges. Each turn
            shares your game view, attachments and up to 12 recent exchanges.
            Zookeeper can read game source and save edits to World history.
          </p>
          {!zoo.agent && <p>Sign in to Zoo Design Studio to use Zookeeper.</p>}
          <button
            aria-pressed={!!hosted && hosted === zoo.agent}
            disabled={locked || !zoo.agent || hosted === zoo.agent}
            onClick={() => zoo.agent && selectAgent(zoo.agent)}
          >
            {hosted && hosted === zoo.agent
              ? 'Using Zookeeper'
              : 'Use Zookeeper'}{' '}
            · Zoo (experimental)
          </button>
          <button onClick={zoo.openBilling}>Usage and billing</button>
          {locked && <p>Finish or remove pending requests before switching.</p>}
        </>
      )}
      {menu === 'agent' &&
        (keeper.codexConnection === 'connected' ? (
          <>
            {!hosted && keeper.connection === 'connected' && (
              <p>
                {keeper.revision
                  ? 'Codex uses your ChatGPT account. It can read and edit game source. Each request includes your view and up to 12 recent exchanges. Edits are saved in World history.'
                  : 'Connected to Codex with ChatGPT. When you send a message, Codex gets your request, up to four recent exchanges and a summary of the scene.'}
              </p>
            )}
            {(hosted || keeper.connection === 'local') && (
              <button disabled={locked} onClick={() => selectAgent('codex')}>
                Use Codex · ChatGPT
              </button>
            )}
          </>
        ) : (
          <>
            {!hosted && (
              <p>
                {checking
                  ? 'Checking Codex…'
                  : keeper.problem ||
                    'Local commands are active. Sign in with ChatGPT to chat with Zookeeper through Codex.'}
              </p>
            )}
            {keeper.busy === 'login' && (
              <p>Finish signing in through your browser.</p>
            )}
            <button
              disabled={checking || locked}
              onClick={() => {
                selectAgent('codex')
                void keeper.connect()
              }}
            >
              {keeper.codexConnection === 'signedOut'
                ? 'Sign in with ChatGPT'
                : 'Connect Codex'}
            </button>
          </>
        ))}
      {menu === 'agent' && keeper.connection === 'connected' && (
        <button
          disabled={locked}
          onClick={() => {
            selectAgent('local')
            keeper.local()
          }}
        >
          Use local commands
        </button>
      )}
      {menu === 'travel' && (
        <>
          <p>You’re at {location}.</p>
          {tools.travel?.map(({ id, label }) => (
            <button key={id} onClick={() => travel(id)}>
              {label}
            </button>
          ))}
        </>
      )}
      {menu === 'objects' &&
        (activity.items.length === 0 ? (
          <p>No objects yet.</p>
        ) : (
          <>
            {activity.items.map((item, index) => (
              <button
                key={index}
                disabled={activity.playing}
                aria-pressed={index === activity.selected}
                onClick={() => choose(index)}
              >
                {index + 1}. {item}
              </button>
            ))}
            <button disabled={activity.playing} onClick={undo}>
              <PlayIcon name="undo" /> Undo last object
            </button>
          </>
        ))}
      {menu === 'help' && (
        <>
          {tools.controls?.map((text, index) => (
            <p key={index}>{text}</p>
          ))}
          <p>Tab opens and closes Zookeeper chat. Enter sends a message.</p>
          {destination && (
            <p>Use the back button to return to the previous project.</p>
          )}
          {document.fullscreenEnabled && (
            <button onClick={fullscreen}>
              <PlayIcon name="full" /> Toggle fullscreen
            </button>
          )}
        </>
      )}
    </section>
  )
}
