import { ActionButton } from '@src/components/ActionButton'

export function HomeProjectActions({
  onCreateProject,
  onCreateFromSample,
}: {
  onCreateProject: () => void
  onCreateFromSample: () => void
}) {
  return (
    <div
      data-testid="home-project-actions"
      className="flex h-full min-h-40 flex-col items-center justify-center gap-3 rounded-sm border border-dashed b-4 bg-2 p-4"
    >
      <ActionButton
        Element="button"
        className="min-h-10 w-full justify-center text-sm"
        onClick={onCreateProject}
        iconStart={{ icon: 'plus', bgClassName: 'bg-transparent' }}
        data-testid="home-new-file"
      >
        Create project
      </ActionButton>
      <ActionButton
        Element="button"
        className="min-h-10 w-full justify-center text-sm"
        onClick={onCreateFromSample}
        iconStart={{ icon: 'importFile', bgClassName: 'bg-transparent' }}
        data-testid="home-create-from-sample"
      >
        Create from a sample
      </ActionButton>
    </div>
  )
}
