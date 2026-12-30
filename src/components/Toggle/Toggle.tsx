import styles from './Toggle.module.css'

interface ToggleProps {
  className?: string
  offLabel?: string
  onLabel?: string
  'aria-labelledby'?: string
  name: string
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void
  checked: boolean
  disabled?: boolean
}

export const Toggle = ({
  className = '',
  offLabel = 'Off',
  onLabel = 'On',
  'aria-labelledby': labelledBy,
  name = '',
  onChange,
  checked,
  disabled = false,
}: ToggleProps) => {
  return (
    <label
      className={`${styles.toggle} ${
        disabled ? 'opacity-50 pointer-events-none' : ''
      } ${className}`}
    >
      <p
        className={checked ? 'text-chalkboard-70 dark:text-chalkboard-50' : ''}
      >
        {offLabel}
      </p>
      <input
        type="checkbox"
        aria-labelledby={labelledBy}
        name={name}
        id={name}
        checked={checked}
        onChange={onChange}
        disabled={disabled}
      />
      <ToggleTrack checked={checked} />
      <p
        className={!checked ? 'text-chalkboard-70 dark:text-chalkboard-50' : ''}
      >
        {onLabel}
      </p>
    </label>
  )
}

/** Visual indicator shared by checkbox and confirmation-based switches. */
export function ToggleTrack({ checked }: { checked: boolean }) {
  return (
    <span aria-hidden="true" className={styles.track} data-checked={checked} />
  )
}
