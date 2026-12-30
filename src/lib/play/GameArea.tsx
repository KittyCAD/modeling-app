import { useSignals } from '@preact/signals-react/runtime'
import { useEffect, useState } from 'react'
import type { LiveEditorGeometry } from '@src/lib/kcl/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { GameView, type Asset } from '@src/lib/play/GameView'
import { cadAsset } from '@src/lib/play/render'
import { createEditorCleanup } from '@src/lib/editors/lifecycle'
import { loadOpeningEditor } from '@src/lib/editors/loadProjectEditor'
import type { EditorsService } from '@src/lib/editors/registry/contract'
import { toProjectRelativePath } from '@src/lib/paths'
import {
  gameFile,
  gameModel,
  parseGame,
  type GameFile,
} from '@src/lib/play/project'
import Rally from '@src/lib/play/rally/Rally'
import { loadCar } from '@src/lib/play/rally/road'
import type { Track } from '@src/lib/play/rally/race'
import { ActionButton } from '@src/components/ActionButton'
import prompt from '@src/lib/play/prompt.txt?raw'
import styles from './Game.module.css'

type Model = Exclude<ReturnType<LiveEditorGeometry['acquire']>, Error>
type Car = Exclude<Awaited<ReturnType<typeof loadCar>>, Error>
type Session =
  | { kind: 'script'; asset: Asset; code: string }
  | { kind: 'rally'; car: Car; track: Track }

function StartGame() {
  const [status, setStatus] = useState('')
  async function copy() {
    try {
      await navigator.clipboard.writeText(prompt)
      setStatus('Paste in Zookeeper and add your game idea.')
    } catch {
      setStatus('Open the prompt below to copy it.')
    }
  }
  return (
    <section className="h-full overflow-auto p-4 text-sm">
      <div className="mx-auto grid max-w-xl gap-3">
        <h2 className="m-0 text-base font-semibold">
          Turn your model into a game
        </h2>
        <p className="m-0">
          Give Zookeeper the Play instructions and your idea. It can build the
          world and rules in <code>game.js</code> at the project root.
        </p>
        <div>
          <ActionButton
            Element="button"
            type="button"
            variant="primary"
            size="sm"
            onClick={() => void copy()}
          >
            Copy Zookeeper prompt
          </ActionButton>
        </div>
        <output className="text-xs text-2">{status}</output>
        <details>
          <summary>View prompt</summary>
          <pre className="select-text whitespace-pre-wrap break-words rounded-md bg-2 p-3 text-xs">
            {prompt}
          </pre>
        </details>
      </div>
    </section>
  )
}

export default function GameArea({
  opening,
  geometry,
  editors,
}: {
  opening: OpenProjectSession
  geometry?: LiveEditorGeometry
  editors?: EditorsService
}) {
  useSignals()
  const project = opening.project.value
  const file = gameFile(project.contents.children)
  if (!file) return <StartGame />
  const path = gameModel(project)
  if (!path || !geometry || !editors) {
    return (
      <div className={styles.wait} role="status">
        {path
          ? 'Waiting for KCL geometry…'
          : 'Add a KCL model to this project to play.'}
      </div>
    )
  }
  return (
    <ProjectGame
      key={path}
      opening={opening}
      editors={editors}
      geometry={geometry}
      path={path}
      file={file}
    />
  )
}

function ProjectGame({
  opening,
  editors,
  geometry,
  path,
  file,
}: {
  opening: OpenProjectSession
  editors: EditorsService
  geometry: LiveEditorGeometry
  path: string
  file: GameFile
}) {
  useSignals()
  const editor = editors.editors.value.find(
    (item) => editors.openingFor(item) === opening && item.src.value === path
  )
  const [model, setModel] = useState<Model | Error>()
  useEffect(() => {
    setModel(undefined)
    if (editor) {
      const cleanup = createEditorCleanup()
      setModel(geometry.acquire(editor, cleanup.onDispose))
      return cleanup.dispose
    }
    // Load the entrypoint without changing the active file or replacing unsaved edits.
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, opening.signal])
    const relative = toProjectRelativePath(
      opening.project.peek().contents.path,
      path
    )
    void loadOpeningEditor(
      path,
      editors,
      opening,
      () => opening.files.readBytes(relative),
      {
        signal,
        reuseExisting: true,
      }
    ).then((loaded) => {
      if (!signal.aborted && loaded instanceof Error) setModel(loaded)
    })
    return () => controller.abort()
  }, [editor, editors, geometry, opening, path])

  if (!editor || !model || model instanceof Error) {
    return (
      <div className={styles.wait} role="status">
        {model instanceof Error ? model.message : 'Loading your model…'}
      </div>
    )
  }
  return <LoadedGame model={model} opening={opening} file={file} />
}

function LoadedGame({
  model,
  opening,
  file,
}: {
  model: Model
  opening: OpenProjectSession
  file: GameFile
}) {
  useSignals()
  const result = model.currentResult.value
  const runtime = result && model.runtimeFor(result)
  const [revision, reload] = useState(0)
  const [session, setSession] = useState<Session | Error>()
  const execution = model.execution.value
  useEffect(() => {
    setSession(undefined)
    if (!result || !runtime) return
    let cancelled = false
    let owned: { dispose: () => void } | undefined
    const active = () =>
      !cancelled &&
      !opening.signal.aborted &&
      model.currentResult.peek() === result &&
      model.runtimeFor(result) === runtime
    async function load() {
      if (!runtime) return
      const game = parseGame(file, await opening.files.read(file))
      if (!active()) return
      if (game instanceof Error) {
        setSession(game)
        return
      }
      const exported = await runtime.exportModel({
        type: 'gltf',
        storage: 'binary',
        presentation: 'compact',
        tessellation: { mode: 'visual' },
        extras: ['geometry_uuids'],
      })
      if (!active()) return
      const glb = exported?.find((entry) => entry.name.endsWith('.glb'))
      if (!glb) {
        setSession(new Error('Add a solid to the KCL model to play.'))
        return
      }
      if (game.kind === 'rally') {
        const car = await loadCar(glb.contents)
        if (car instanceof Error) {
          if (active()) setSession(car)
          return
        }
        if (!active()) {
          car.dispose()
          return
        }
        owned = car
        setSession({ ...game, car })
        return
      }
      const asset = await cadAsset(glb.contents)
      if (!active()) {
        asset.dispose()
        return
      }
      owned = asset
      setSession({ ...game, asset })
    }
    load().catch((reason: unknown) => {
      if (active())
        setSession(
          reason instanceof Error
            ? reason
            : new Error('Could not load the game.')
        )
    })
    return () => {
      cancelled = true
      owned?.dispose()
    }
  }, [model, opening, file, result, runtime, revision])
  const error =
    execution.error ?? (session instanceof Error ? session : undefined)
  const refresh = () => {
    reload((count) => count + 1)
    if (execution.error || execution.stale) void model.render()
  }
  if (execution.running)
    return (
      <div className={styles.wait} role="status">
        Rendering your model…
      </div>
    )
  if (
    error ||
    execution.stale ||
    !runtime ||
    !session ||
    session instanceof Error
  ) {
    return (
      <div className={styles.wait}>
        <div role="status">
          {error?.message ??
            (execution.stale
              ? 'Render the updated model to play.'
              : 'Loading your game…')}
        </div>
        {(error || execution.stale) && (
          <button type="button" className="bg-3 hover:bg-4" onClick={refresh}>
            Reload
          </button>
        )}
      </div>
    )
  }
  if (session.kind === 'rally')
    return <Rally car={session.car} track={session.track} />
  return <GameView asset={session.asset} code={session.code} reload={refresh} />
}
