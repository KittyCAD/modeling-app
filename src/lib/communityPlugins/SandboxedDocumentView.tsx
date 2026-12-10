import type { CustomViewNode, CustomViewState } from '@zoo/zds-plugin'
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import { useFitSlide } from '@src/lib/markdownSlides/presentation'
import { CustomIcon } from '@src/components/CustomIcon'
import type { SlideShortcutFocus } from '@src/lib/markdownSlides/shortcuts'
import {
  slideButtonClass,
  slideStyles as styles,
} from '@src/lib/markdownSlides/presentationStyles'
import { isErr } from '@src/lib/trap'

const layouts = {
  column: 'flex min-h-0 flex-1 flex-col',
  row: 'flex flex-wrap items-center gap-2',
  toolbar:
    'z-10 flex shrink-0 flex-wrap items-center gap-3 border-b b-4 bg-1 px-4 py-2 text-sm text-default',
  canvas: `relative flex min-h-0 flex-1 flex-col overflow-auto ${styles.customCanvas}`,
  stage: '',
  overlay: styles.presentationNavigation,
  'overlay-top': styles.presentationExit,
}

export function SandboxedDocumentView({
  active,
  title,
  state,
  render,
  dispatch,
  shortcutFocus,
  deckRef,
  page,
  theme,
  markers,
}: {
  active: boolean
  title: string
  state: CustomViewState
  render: (state: CustomViewState) => CustomViewNode | Error
  dispatch: (action: string, activated: boolean) => void
  shortcutFocus?: SlideShortcutFocus
  deckRef: RefObject<HTMLElement | null>
  page: ReactNode
  theme?: string
  markers?: string
}) {
  const viewport = useRef<HTMLElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const themeId = useId()
  const [tree, setTree] = useState<CustomViewNode | Error>()
  useLayoutEffect(() => {
    if (active) setTree(render(state))
  }, [active, render, state])
  useFitSlide(viewport, stage, state.presenting && !!tree, state.page)
  useLayoutEffect(() => {
    const deck = deckRef.current
    return () => {
      if (deck) shortcutFocus?.blur(deck)
    }
  }, [deckRef, shortcutFocus])
  const onShortcut = useRef(dispatch)
  useLayoutEffect(() => {
    onShortcut.current = dispatch
  }, [dispatch])

  function draw(node: CustomViewNode, key: number, root = false): ReactNode {
    switch (node.kind) {
      case 'group': {
        const fitted = node.layout === 'stage'
        const layout = fitted
          ? state.presenting
            ? styles.presentationStage
            : `mx-auto max-w-[80rem] ${styles.inlineSlide}`
          : node.layout === 'canvas' && state.presenting
            ? `relative min-h-0 flex-1 overflow-hidden ${styles.customCanvas}`
            : node.layout && layouts[node.layout]
        return (
          <div
            key={key}
            className={[layout, node.className].filter(Boolean).join(' ')}
            ref={fitted ? stage : undefined}
          >
            {root &&
              markers &&
              Array.from(
                markers.matchAll(
                  /<span class="([\w -]+)" aria-hidden="true"><\/span>/g
                ),
                ([, name], index) => (
                  <span
                    key={`marker-${index}`}
                    className={name}
                    hidden
                    aria-hidden
                  />
                )
              )}
            {node.children.map((child, index) => draw(child, index))}
          </div>
        )
      }
      case 'page':
        return (
          <section key={key} className="relative p-6 sm:p-10">
            {page}
          </section>
        )
      case 'text':
        return (
          <span
            key={key}
            className={node.visuallyHidden ? 'sr-only' : undefined}
            role={node.status ? 'status' : undefined}
          >
            {node.text}
          </span>
        )
      case 'button':
        return (
          <button
            key={key}
            type="button"
            className={node.icon ? styles.presentationButton : slideButtonClass}
            aria-label={node.icon ? node.text : undefined}
            disabled={node.disabled}
            onClick={() => dispatch(node.action, true)}
          >
            {node.icon === 'close' ? (
              <CustomIcon name="close" className="size-4" aria-hidden />
            ) : node.icon ? (
              <span
                aria-hidden="true"
                className={styles.presentationChevron}
                data-direction={node.icon}
              />
            ) : (
              node.text
            )}
          </button>
        )
      case 'progress':
        return (
          <progress
            key={key}
            className={styles.presentationProgress}
            aria-label={node.label}
            max={node.max}
            value={node.value}
          />
        )
    }
  }

  return (
    <section
      ref={(element) => {
        viewport.current = element
        deckRef.current = element
      }}
      aria-label={title}
      aria-busy={state.running}
      // The view receives presentation shortcuts when it has keyboard focus.
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      onFocus={(event) => {
        if (event.target.closest('[data-slide-text-editor]')) {
          shortcutFocus?.blur(event.currentTarget)
        } else {
          shortcutFocus?.focus(event.currentTarget, event.target, (action) =>
            onShortcut.current(action, false)
          )
        }
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          shortcutFocus?.blur(event.currentTarget)
      }}
      className={`relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden [contain:paint] ${styles.slideDeck} ${theme || state.presenting ? styles.themedCanvas : ''} ${state.presenting ? styles.presentation : ''}`}
    >
      {theme && (
        <style>{`@scope ([data-custom-view="${themeId}"]) { ${theme} }`}</style>
      )}
      <div data-custom-view={themeId} className="flex min-h-0 flex-1 flex-col">
        {isErr(tree) ? (
          <p role="alert">{tree.message}</p>
        ) : (
          tree && draw(tree, 0, true)
        )}
      </div>
    </section>
  )
}
