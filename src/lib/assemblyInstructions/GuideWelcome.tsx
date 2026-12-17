import { useId, type ReactNode } from 'react'
import pistonPin from '@src/lib/assemblyInstructions/piston-pin.webp'
import css from './AssemblyGuidePane.module.css'

export function GuideWelcome({
  children,
}: {
  children: (descriptionId: string) => ReactNode
}) {
  const descriptionId = useId()
  return (
    <div className={css.welcome}>
      <div className="my-auto flex w-full max-w-sm shrink-0 flex-col items-start self-center">
        <img
          src={pistonPin}
          alt=""
          width={576}
          height={343}
          className={css.welcomeArt}
        />
        <h2 className="mb-2 text-balance text-lg font-semibold leading-tight">
          See how your assembly fits together
        </h2>
        <p
          id={descriptionId}
          className="mb-4 max-w-prose text-pretty text-sm leading-snug text-2"
        >
          Zookeeper uses your model to show which part goes in next. Play each
          step in 3D and look inside with a section cut.
        </p>
        <div className="flex max-w-full flex-col items-start gap-2 text-sm text-2">
          {children(descriptionId)}
        </div>
      </div>
    </div>
  )
}

export function ChooseAssemblyProject() {
  return (
    <GuideWelcome>
      {() => (
        <p role="status">Select a project in Libraries to open its guide.</p>
      )}
    </GuideWelcome>
  )
}
