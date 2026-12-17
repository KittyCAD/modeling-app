import type { AnimationItem } from 'lottie-web'
import { useEffect, useRef } from 'react'
import styles from './Composer.module.css'

export function ComposerLogo({ onFinish }: { onFinish: () => void }) {
  const host = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const container = host.current
    if (!container) return
    let disposed = false
    let player: AnimationItem | undefined
    const timeout = window.setTimeout(onFinish, 5000)
    async function play(element: HTMLSpanElement) {
      const [{ default: lottie }, { default: data }] = await Promise.all([
        import('lottie-web/build/player/lottie_light'),
        import('@src/lib/zookeeper/components/zoo-logo.json'),
      ])
      if (disposed) return
      player = lottie.loadAnimation({
        container: element,
        animationData: structuredClone(data),
        renderer: 'svg',
        rendererSettings: { viewBoxSize: '238 302 969 321' },
        initialSegment: [0, 111],
        autoplay: false,
        loop: false,
      })
      player.addEventListener('complete', onFinish)
      player.play()
    }
    void play(container).catch(() => {
      if (!disposed) onFinish()
    })
    return () => {
      disposed = true
      window.clearTimeout(timeout)
      player?.destroy()
    }
  }, [onFinish])

  return (
    <span
      className={styles.intro}
      data-testid="composer-intro"
      aria-hidden="true"
    >
      <span ref={host} className={styles.logo} />
    </span>
  )
}
