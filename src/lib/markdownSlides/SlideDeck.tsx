import { Dialog } from '@headlessui/react'
import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import {
  useFitSlide,
  type useSlidePresentation,
} from '@src/lib/markdownSlides/presentation'
import { slideButtonClass } from '@src/lib/markdownSlides/presentationStyles'
import type {
  SlideAction,
  SlideShortcutFocus,
} from '@src/lib/markdownSlides/shortcuts'
import styles from './MarkdownSlides.module.css'

export function SlidePresentationDialog({
  presentation,
  deckRef,
  children,
}: {
  presentation: ReturnType<typeof useSlidePresentation>
  deckRef: RefObject<HTMLElement | null>
  children: ReactNode
}) {
  if (!presentation.presenting) return null
  return (
    <Dialog
      open
      onClose={presentation.close}
      initialFocus={deckRef}
      className="fixed inset-0 z-50"
    >
      <Dialog.Panel
        ref={presentation.attachPanel}
        className="flex size-full flex-col bg-1"
      >
        <Dialog.Title className="sr-only">Slide presentation</Dialog.Title>
        {children}
      </Dialog.Panel>
    </Dialog>
  )
}

export function SlideDeck({
  count,
  loading,
  content,
  firstSlideHtml,
  leadingAction,
  current,
  navigate,
  shortcutFocus,
  deckRef,
  theme,
  presentationAction,
  onExitPresentation,
}: {
  count: number
  loading: boolean
  content: ReactNode
  firstSlideHtml?: string
  leadingAction?: ReactNode
  current: number
  navigate: (action: SlideAction) => void
  shortcutFocus?: SlideShortcutFocus
  deckRef: RefObject<HTMLElement | null>
  theme?: string
  presentationAction?: ReactNode
  onExitPresentation?: () => void
}) {
  const scrollArea = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const presenting = !!onExitPresentation
  useFitSlide(scrollArea, stageRef, presenting, current)
  const themeId = useId()
  const themeMarkers = theme
    ? Array.from(
        firstSlideHtml?.matchAll(
          /<span class="([\w -]+)" aria-hidden="true"><\/span>/g
        ) ?? [],
        (match) => match[1]
      )
    : []
  const slidePosition = count ? `Slide ${current + 1} of ${count}` : 'No slides'

  const navigation = (isPresentation: boolean) => (
    <>
      <button
        type="button"
        className={
          isPresentation ? styles.presentationButton : slideButtonClass
        }
        aria-label={isPresentation ? 'Previous' : undefined}
        aria-disabled={current === 0}
        onClick={() => navigate('previous')}
      >
        {isPresentation ? (
          <CustomIcon name="arrowShortLeft" className="size-8" aria-hidden />
        ) : (
          'Previous'
        )}
      </button>
      <span
        role="status"
        className={
          isPresentation ? 'sr-only' : 'whitespace-nowrap text-sm tabular-nums'
        }
      >
        {slidePosition}
      </span>
      <button
        type="button"
        className={
          isPresentation ? styles.presentationButton : slideButtonClass
        }
        aria-label={isPresentation ? 'Next' : undefined}
        aria-disabled={current + 1 >= count}
        onClick={() => navigate('next')}
      >
        {isPresentation ? (
          <CustomIcon name="arrowShortRight" className="size-8" aria-hidden />
        ) : (
          'Next'
        )}
      </button>
    </>
  )

  useEffect(() => {
    if (scrollArea.current) scrollArea.current.scrollTop = 0
  }, [current])

  useEffect(() => {
    const deck = deckRef.current
    return () => {
      if (deck) shortcutFocus?.blur(deck)
    }
  }, [deckRef, shortcutFocus])

  return (
    <section
      ref={deckRef}
      aria-label="Markdown slides"
      aria-busy={loading}
      // Keep the deck itself reachable for keyboard navigation and scrolling.
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      onFocus={(event) => {
        if (event.target.closest('[data-slide-text-editor]'))
          shortcutFocus?.blur(event.currentTarget)
        else shortcutFocus?.focus(event.currentTarget, event.target, navigate)
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          shortcutFocus?.blur(event.currentTarget)
        }
      }}
      className={
        presenting
          ? `flex min-h-0 min-w-0 flex-1 flex-col outline-none ${styles.slideDeck} ${styles.presentation}`
          : `flex min-h-0 min-w-0 flex-1 flex-col bg-1 ${styles.slideDeck}`
      }
    >
      {!presenting && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b b-4 px-4 py-1.5">
          <div className="flex items-center gap-3">
            {leadingAction}
            {navigation(false)}
          </div>
          {presentationAction}
        </div>
      )}
      <div
        ref={scrollArea}
        className={
          presenting
            ? 'relative min-h-0 flex-1 overflow-hidden'
            : 'min-h-0 flex-1 overflow-auto'
        }
      >
        {theme || presenting ? (
          <div className={styles.themedCanvas}>
            {theme && (
              <style>{`@scope ([data-slide-theme="${themeId}"]) { ${theme} }`}</style>
            )}
            <div data-slide-theme={themeId} className="flex flex-1 flex-col">
              <div className="slides-container flex flex-1 flex-col">
                {themeMarkers.map((marker, index) => (
                  <span
                    key={index}
                    className={marker}
                    hidden
                    aria-hidden="true"
                  />
                ))}
                <div
                  className={`reveal flex-1 ${presenting ? '' : styles.inlineCanvas}`}
                >
                  <div
                    ref={stageRef}
                    className={
                      presenting
                        ? `slides ${styles.presentationStage}`
                        : `slides mx-auto max-w-[80rem] ${styles.inlineSlide}`
                    }
                  >
                    <section
                      className={
                        presenting
                          ? styles.presentationSlide
                          : 'relative p-6 sm:p-10'
                      }
                    >
                      {content}
                    </section>
                  </div>
                  {presenting && (
                    <>
                      <div className={styles.presentationExit}>
                        <button
                          type="button"
                          className={styles.presentationButton}
                          aria-label="Exit presentation"
                          onClick={onExitPresentation}
                        >
                          <CustomIcon
                            name="close"
                            className="size-6"
                            aria-hidden
                          />
                        </button>
                      </div>
                      <div className={styles.presentationNavigation}>
                        {navigation(true)}
                      </div>
                      {count > 1 && (
                        <progress
                          className={styles.presentationProgress}
                          max={count}
                          value={current + 1}
                          aria-label="Presentation progress"
                        />
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className={`min-h-full ${styles.inlineCanvas}`}>
            <div
              className={`mx-auto max-w-5xl p-6 sm:p-10 ${styles.inlineSlide}`}
            >
              {content}
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
