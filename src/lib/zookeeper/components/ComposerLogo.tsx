import { Logo } from '@src/components/Logo'
import styles from './Composer.module.css'

export function ComposerLogo({ visible }: { visible: boolean }) {
  return (
    <Logo
      role="img"
      aria-label="Zoo"
      data-hidden={!visible || undefined}
      className={`${styles.logo} mx-auto h-auto w-[126px] max-w-full text-primary`}
    />
  )
}
