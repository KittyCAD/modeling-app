import { useSignals } from '@preact/signals-react/runtime'
import { useState } from 'react'
import { SearchablePicker } from '@src/lib/searchablePicker/SearchablePicker'
import { useApp } from '@src/lib/boot'
import { homeProjectEntriesFacet } from '@src/registry/contracts/homeProjects'
import { ActionButton } from '@src/components/ActionButton'
import { Logo } from '@src/components/Logo'
import styles from './Composer.module.css'

const icons = {
  'Attach a file': 'm5 8 4-4a2 2 0 0 1 3 3l-5 5a3 3 0 0 1-4-4l5-5',
  'Voice input':
    'M6 4a2 2 0 0 1 4 0v3a2 2 0 0 1-4 0ZM4 7a4 4 0 0 0 8 0M8 11v3M6 14h4',
  'Send message': 'M8 13V3M4 7l4-4 4 4',
}

function Tool({ label }: { label: keyof typeof icons }) {
  return (
    <ActionButton
      Element="button"
      type="button"
      aria-disabled="true"
      aria-label={label}
      title={label}
      variant={label === 'Send message' ? 'zookeeper' : 'secondary'}
      size="sm"
      iconOnly
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d={icons[label]} />
      </svg>
    </ActionButton>
  )
}

function ProjectPicker() {
  useSignals()
  const { registry } = useApp()
  const projects = registry.observe(homeProjectEntriesFacet).value
  const [projectId, setProjectId] = useState('')
  return (
    <SearchablePicker
      placement="inline"
      label="Zookeeper project"
      buttonLabel="Show projects"
      value={projectId}
      fallbackLabel="+ New Project"
      options={[
        { id: '', label: '+ New Project' },
        ...projects.map((project) => ({
          id: project.id,
          label: project.title || project.name,
        })),
      ]}
      onChange={setProjectId}
    />
  )
}

const modes = ['Standard', 'Thoughtful', 'Pro', 'Ultra', 'Auto'].map(
  (label) => ({ id: label, label })
)

export function Composer() {
  const [mode, setMode] = useState('Thoughtful')
  const [animateFocus, setAnimateFocus] = useState(true)
  return (
    <section
      aria-label="Zookeeper"
      className={`${styles.area} bg-default text-default`}
    >
      <div className={styles.conversation}>
        <div className={styles.prompt}>
          <Logo
            className={`${styles.logo} text-primary`}
            role="img"
            aria-label="Zoo"
          />
          <div
            className={`${styles.field} rounded-md bg-2 focus-within:bg-3/50`}
          >
            <span
              className={`${styles.focusOutline} ${animateFocus ? styles.sweep : ''}`}
            >
              <svg width="100%" height="100%" aria-hidden="true">
                <rect width="100%" height="100%" rx="6" pathLength="100" />
              </svg>
            </span>
            <textarea
              aria-label="Message Zookeeper"
              placeholder="What would you like to do?"
              rows={2}
              onBlur={() => setAnimateFocus(false)}
              className="w-full resize-none border-0 bg-transparent text-sm text-default placeholder:text-2 focus-visible:outline-none"
            />
            <div className={styles.actions}>
              <ProjectPicker />
              <Tool label="Attach a file" />
            </div>
            <div className={styles.send}>
              <div className={styles.mode}>
                <SearchablePicker
                  placement="inline"
                  label="Zookeeper mode"
                  buttonLabel="Show Zookeeper modes"
                  value={mode}
                  options={modes}
                  onChange={setMode}
                />
              </div>
              <Tool label="Voice input" />
              <Tool label="Send message" />
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
