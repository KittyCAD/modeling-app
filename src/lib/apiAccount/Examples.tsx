import { useState, type ReactNode } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import { openExternalBrowserIfDesktop } from '@src/lib/openWindow'
import styles from './Playground.module.css'

export function External({
  href,
  children,
}: {
  href: string
  children: ReactNode
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={openExternalBrowserIfDesktop(href)}
      className={styles.link}
    >
      {children}
      <CustomIcon
        name="arrowRight"
        className="h-3 w-3 -rotate-45"
        aria-hidden
      />
    </a>
  )
}

export function Code({ text, language }: { text: string; language: string }) {
  const [copy, setCopy] = useState('')
  async function copyText() {
    try {
      await navigator.clipboard.writeText(text)
      setCopy('Copied')
    } catch {
      setCopy('Select and copy manually')
    }
  }
  return (
    <div className={styles.code} data-command={language === 'CLI command'}>
      <button
        type="button"
        className={styles.copy}
        aria-label={'Copy ' + language}
        title={'Copy ' + language}
        onClick={() => void copyText()}
        onBlur={() => setCopy('')}
      >
        <CustomIcon
          name={copy === 'Copied' ? 'checkmark' : 'clipboard'}
          className="h-4 w-4"
          aria-hidden
        />
        <span aria-live="polite">{copy}</span>
      </button>
      <textarea
        aria-label={language}
        readOnly
        spellCheck={false}
        value={text}
      />
    </div>
  )
}
