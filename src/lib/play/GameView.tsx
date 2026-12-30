import { useEffect, useRef, useState } from 'react'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import { createView, type cadAsset } from '@src/lib/play/render'
import { createGame, controls, type Game } from '@src/lib/play/runtime'
import type { SceneSpec } from '@src/lib/play/scene'
import styles from './Game.module.css'

export type Asset = Awaited<ReturnType<typeof cadAsset>>
type Label = Pick<SceneSpec, 'title' | 'actions' | 'status'>

export function GameView({
  asset,
  code,
  reload,
}: {
  asset: Asset
  code: string
  reload: () => void
}) {
  const surface = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const overlay = useRef<HTMLCanvasElement>(null)
  const [input] = useState(controls)
  const [label, setLabel] = useState<Label>()
  const [error, setError] = useState('')
  const [paused, setPaused] = useState(false)
  const [run, setRun] = useState(0)
  const pauseControl = useRef<(pause: boolean) => void>(() => {})
  const focus = () => surface.current?.focus({ preventScroll: true })
  const pause = (value: boolean) => {
    pauseControl.current(value)
    if (!value) focus()
  }

  useEffect(() => {
    const target = canvas.current
    const text = overlay.current
    if (!target || !text) return
    let disposed = false
    let view: ReturnType<typeof createView> | undefined
    let script: Game | undefined
    let observer: ResizeObserver | undefined
    let id = 0,
      last = 0
    let frozen = false
    let lastLabel = ''
    let scene: SceneSpec | undefined
    setLabel(undefined)
    setError('')
    setPaused(false)
    function fail(reason: unknown) {
      if (disposed) return
      setError(
        reason instanceof Error ? reason.message : 'Could not run this game.'
      )
      frozen = true
      cancelAnimationFrame(id)
    }
    function frame(now: number) {
      if (disposed || frozen || !script || !view) return
      try {
        const next = script.frame(
          last ? (now - last) / 1000 : 0,
          input.sample(view.aspect())
        )
        if (next instanceof Error) {
          fail(next)
          return
        }
        scene = next
        last = now
        view.draw(next)
        const { title, actions, status } = next
        const update = { title, actions, status }
        const key = JSON.stringify(update)
        if (key !== lastLabel) {
          lastLabel = key
          setLabel(update)
        }
        id = requestAnimationFrame(frame)
      } catch (reason) {
        fail(reason)
      }
    }
    function freeze(value: boolean) {
      if (frozen === value || disposed) return
      input.clear()
      frozen = value
      last = 0
      setPaused(value)
      cancelAnimationFrame(id)
      if (!value) id = requestAnimationFrame(frame)
    }
    function onHidden() {
      if (document.hidden) freeze(true)
    }
    function onBlur() {
      freeze(true)
    }
    async function boot() {
      const game = await createGame(code)
      if (game instanceof Error) {
        fail(game)
        return
      }
      if (disposed) {
        game.dispose()
        return
      }
      script = game
      if (!target || !text) return
      const renderer = createView(target, text, asset.model)
      view = renderer
      observer = new ResizeObserver(() => {
        renderer.resize()
        if (scene) renderer.draw(scene)
      })
      observer.observe(target)
      renderer.resize()
      pauseControl.current = freeze
      window.addEventListener('blur', onBlur)
      document.addEventListener('visibilitychange', onHidden)
      id = requestAnimationFrame(frame)
    }
    boot().catch(fail)
    return () => {
      disposed = true
      cancelAnimationFrame(id)
      window.removeEventListener('blur', onBlur)
      document.removeEventListener('visibilitychange', onHidden)
      pauseControl.current = () => {}
      observer?.disconnect()
      input.clear()
      script?.dispose()
      view?.dispose()
    }
  }, [asset, code, input, run])
  return (
    <>
      <AreaMenu>
        <button
          type="button"
          className={styles.tool}
          aria-label={paused ? 'Resume' : 'Pause'}
          title={paused ? 'Resume' : 'Pause'}
          data-glyph={paused ? '▷' : 'Ⅱ'}
          disabled={!label || !!error}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => pause(!paused)}
        >
          {paused ? 'Resume' : 'Pause'}
        </button>
        <button
          type="button"
          className={styles.tool}
          aria-label="Restart"
          title="Restart"
          data-glyph="↺"
          onClick={() => {
            setRun((n) => n + 1)
            focus()
          }}
        >
          Restart
        </button>
        <button
          type="button"
          className={styles.tool}
          aria-label="Reload"
          data-glyph="↻"
          title="Read the saved game script and model again"
          onClick={reload}
        >
          Reload
        </button>
      </AreaMenu>
      <div
        ref={surface}
        className={styles.surface}
        tabIndex={-1}
        role="application"
        aria-label={label?.title || 'Play'}
        onKeyDown={(e) => {
          if (
            e.metaKey ||
            e.altKey ||
            e.ctrlKey ||
            e.key === 'Tab' ||
            e.target instanceof HTMLButtonElement
          )
            return
          e.preventDefault()
          e.stopPropagation()
          if (e.repeat) return
          if (e.key === 'Escape') {
            pause(!paused)
            return
          }
          if (!paused) input.down(e.code)
        }}
        onKeyUp={(e) => {
          input.up(e.code)
        }}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget))
            pauseControl.current(true)
        }}
      >
        <div className={styles.stage}>
          <canvas
            aria-label="Game world"
            ref={canvas}
            onPointerMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect()
              input.pointer.x = (100 * (e.clientX - rect.left)) / rect.width
              input.pointer.y = (100 * (e.clientY - rect.top)) / rect.height
            }}
            onPointerDown={(e) => {
              focus()
              const rect = e.currentTarget.getBoundingClientRect()
              input.pointer.x = (100 * (e.clientX - rect.left)) / rect.width
              input.pointer.y = (100 * (e.clientY - rect.top)) / rect.height
              input.pointer.down = input.pointer.pressed = true
              e.currentTarget.setPointerCapture(e.pointerId)
            }}
            onLostPointerCapture={() => {
              input.pointer.down = false
            }}
          />
          <canvas aria-hidden="true" ref={overlay} />
          {error ? (
            <div className={styles.mask} role="alert">
              {error}
            </div>
          ) : paused ? (
            <div className={styles.mask}>
              <button type="button" onClick={() => pause(false)}>
                Resume game
              </button>
            </div>
          ) : !label ? (
            <div className={styles.mask}>Starting game…</div>
          ) : null}
        </div>
        {label && (
          <div className={styles.footer}>
            <div className={styles.status} role="status">
              {label.status || label.title}
            </div>
            {!!label.actions.length && (
              <div className={styles.controls}>
                {label.actions.map(({ key, label: caption }, i) => (
                  <button
                    type="button"
                    className="bg-3 hover:bg-4"
                    key={key + i}
                    disabled={paused || !!error}
                    title={key}
                    onPointerDown={(e) => {
                      e.preventDefault()
                      focus()
                      e.currentTarget.setPointerCapture(e.pointerId)
                      input.down(key)
                    }}
                    onLostPointerCapture={() => input.up(key)}
                    onClick={(e) => {
                      if (!e.detail) {
                        focus()
                        input.down(key)
                        input.up(key)
                      }
                    }}
                  >
                    {caption}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </>
  )
}
