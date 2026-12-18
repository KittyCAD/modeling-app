import pistonPin from '@src/lib/assemblyInstructions/piston-pin.webp'
import css from './AssemblyGuidePane.module.css'

export function GuideWelcome({ project }: { project: boolean }) {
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
          {project ? 'No assembly guides yet' : 'Assembly guides'}
        </h2>
        <p
          role="status"
          className="max-w-prose text-pretty text-sm leading-snug text-2"
        >
          {project
            ? 'Ask Zookeeper in chat for assembly instructions for your model. Saved guides will appear here with their steps and diagrams.'
            : 'Open a project to see its saved guides. Ask Zookeeper in chat for assembly instructions.'}
        </p>
      </div>
    </div>
  )
}

export function ChooseAssemblyProject() {
  return <GuideWelcome project={false} />
}
