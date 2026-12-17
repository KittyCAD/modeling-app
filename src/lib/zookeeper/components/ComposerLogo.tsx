import type { AnimationItem } from 'lottie-web'
import { useEffect, useRef, useState } from 'react'
import { Logo } from '@src/components/Logo'
import styles from './Composer.module.css'

export function ComposerLogo({ visible }: { visible: boolean }) {
  const host = useRef<HTMLSpanElement>(null)
  const player = useRef<AnimationItem | null>(null)
  const [failed, setFailed] = useState(false)
  const [introducing, setIntroducing] = useState(visible)

  useEffect(() => {
    return () => {
      player.current?.destroy()
      player.current = null
    }
  }, [])

  useEffect(() => {
    const container = host.current
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    if (!container || !motion || failed) return
    let disposed = false

    const update = async () => {
      if (motion.matches || !visible) setIntroducing(false)
      if (motion.matches) {
        player.current?.destroy()
        player.current = null
        return
      }
      if (!visible) {
        const animation = player.current
        if (animation) {
          animation.setDirection(-1)
          // Rewind during the logo's 240ms exit transition.
          animation.setSpeed(animation.getDuration(false) / 0.24)
          animation.play()
        }
        return
      }
      if (!player.current) {
        // The same SVG animation used in the zoo.dev footer.
        const [{ default: lottie }, { default: data }] = await Promise.all([
          import('lottie-web/build/player/lottie_light'),
          import('@src/lib/zookeeper/components/zoo-logo.json'),
        ])
        if (disposed || motion.matches || player.current) return
        player.current = lottie.loadAnimation({
          container,
          animationData: structuredClone(data),
          renderer: 'svg',
          // Frame the artwork inside the website's padded 1440 × 960 canvas.
          rendererSettings: { viewBoxSize: '238 302 969 321' },
          // The final O settles at frame 110. The rest is a still hold.
          initialSegment: [0, 111],
          autoplay: false,
          loop: false,
        })
        player.current.addEventListener('complete', () => setIntroducing(false))
      }
      player.current.setDirection(1)
      player.current.setSpeed(1)
      player.current.play()
    }

    const sync = () =>
      void update().catch(() => {
        // Keep the static mark if the animation chunk is unavailable.
        if (disposed) return
        player.current?.destroy()
        player.current = null
        container.replaceChildren()
        setFailed(true)
      })
    sync()
    motion.addEventListener('change', sync)
    return () => {
      disposed = true
      motion.removeEventListener('change', sync)
    }
  }, [failed, visible])

  return (
    <span
      role="img"
      aria-label="Zoo"
      data-hidden={!visible || undefined}
      data-fallback={failed || undefined}
      data-intro={(visible && introducing && !failed) || undefined}
      className={`${styles.logo} mx-auto w-[126px] max-w-full text-primary`}
    >
      <Logo aria-hidden="true" className="block h-full w-full" />
      <span ref={host} aria-hidden="true" />
    </span>
  )
}
