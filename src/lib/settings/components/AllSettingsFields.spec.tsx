import { TestNavigation } from '@src/test-setup/navigation'
import { SettingsNavigation } from '@src/lib/settings/SettingsNavigation'
import { AllSettingsFields } from '@src/lib/settings/components/AllSettingsFields'
import { Setting } from '@src/lib/settings/Setting'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

const edit = vi.fn()
const cursor = new Setting<boolean>({
  defaultValue: true,
  hideOnLevel: 'project',
  validate: () => true,
})
const unit = new Setting<string>({ defaultValue: 'mm', validate: () => true })
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    auth: {
      useAuthState: () => ({
        matches: (state: string) => state === 'loggedIn',
        context: { user: { id: 'test' } },
      }),
    },
    registry: {
      observe: () => ({ value: [] }),
      optional: () => undefined,
      get: () => [],
    },
    settings: {
      edit,
      useSettings: () => ({
        textEditor: { blinkingCursor: cursor },
        app: {
          theme: new Setting<unknown>({
            defaultValue: 'dark',
            validate: () => true,
            hideOnLevel: 'project',
          }),
          namedViews: new Setting<unknown>({
            defaultValue: {},
            validate: () => true,
            hideOnLevel: 'user',
          }),
        },
        plugins: {
          slicer: new Setting<unknown>({
            defaultValue: false,
            validate: () => true,
          }),
        },
        modeling: {
          enableSSAO: new Setting<unknown>({
            defaultValue: true,
            validate: () => true,
            hideOnLevel: 'project',
          }),
          cameraOrbit: new Setting<unknown>({
            defaultValue: 'spherical',
            validate: () => true,
            hideOnLevel: 'project',
          }),
          showSketchGrid: new Setting<unknown>({
            defaultValue: true,
            validate: () => true,
          }),
          defaultUnit: unit,
        },
      }),
    },
    userFeatures: { useContext: () => ({}) },
  }),
}))
vi.mock('@src/routes/Onboarding/utils', () => ({
  useOnboardingStartPending: () => false,
}))
vi.mock('@src/lib/settings/components/SettingsFieldInput', () => ({
  SettingsFieldInput: () => <input />,
}))
function openSettings(hash = '') {
  render(
    <TestNavigation initialEntries={[`/home/settings?tab=user${hash}`]}>
      <SettingsNavigation>
        <AllSettingsFields level="user" projectPath={undefined} />
      </SettingsNavigation>
    </TestNavigation>
  )
}

test('opens App and shows only the selected settings category', () => {
  openSettings()
  expect(screen.getByRole('button', { name: /core plugins/i })).toBeVisible()
  expect(screen.getByRole('button', { name: /app/i })).toHaveAttribute(
    'aria-current',
    'true'
  )
  expect(screen.getByTestId('theme')).toBeVisible()
  expect(screen.queryByTestId('defaultUnit')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Modeling' }))
  expect(screen.getByRole('button', { name: 'Modeling' })).toHaveAttribute(
    'aria-current',
    'true'
  )
  expect(screen.queryByTestId('theme')).toBeNull()
  expect(screen.getByTestId('defaultUnit')).toBeVisible()
})

test('a setting link opens its category instead of App', () => {
  openSettings('#defaultUnit')
  expect(screen.getByTestId('defaultUnit')).toBeVisible()
  expect(screen.queryByTestId('theme')).toBeNull()
})

test('includes user preferences alongside project settings', () => {
  render(
    <TestNavigation initialEntries={['/settings?tab=project#category-app']}>
      <SettingsNavigation>
        <AllSettingsFields level="project" projectPath="/project" />
      </SettingsNavigation>
    </TestNavigation>
  )
  expect(screen.getByTestId('theme')).toBeVisible()
  expect(screen.queryByTestId('namedViews')).toBeNull()
})

test('switching scope leaves the project override intact', () => {
  unit.project = 'cm'
  try {
    render(
      <TestNavigation initialEntries={['/settings?tab=project#defaultUnit']}>
        <SettingsNavigation>
          <AllSettingsFields level="project" projectPath="/project" />
        </SettingsNavigation>
      </TestNavigation>
    )
    const scope = screen.getByRole('combobox', {
      name: /edit default unit for/i,
    })
    expect(scope).toHaveValue('project')
    fireEvent.change(scope, { target: { value: 'user' } })
    expect(scope).toHaveValue('user')
    expect(screen.getByText('Overridden in this project')).toBeVisible()
    expect(unit.project).toBe('cm')
  } finally {
    unit.project = undefined
  }
})

test('read-only projects still allow category navigation', () => {
  render(
    <TestNavigation initialEntries={['/settings?tab=project#settings-about']}>
      <SettingsNavigation>
        <AllSettingsFields
          level="project"
          projectPath="/project"
          projectReadOnly
        />
      </SettingsNavigation>
    </TestNavigation>
  )
  fireEvent.click(screen.getByRole('button', { name: 'Modeling' }))
  expect(screen.getByTestId('defaultUnit')).toBeVisible()
  expect(
    screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)
  ).toEqual(['Units', 'Camera & Navigation', 'Rendering', 'Grid & Snapping'])
  const input = () => screen.getByTestId('defaultUnit').querySelector('input')
  expect(input()).toBeDisabled()
  fireEvent.change(
    screen.getByRole('combobox', { name: /edit default unit for/i }),
    { target: { value: 'user' } }
  )
  expect(input()).toBeEnabled()
})

test('groups visible Modeling settings and keeps linked settings in their subsection', () => {
  openSettings('#enableSSAO')
  expect(
    screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)
  ).toEqual(['Units', 'Camera & Navigation', 'Rendering', 'Grid & Snapping'])
  expect(screen.getByRole('region', { name: 'Rendering' })).toContainElement(
    screen.getByTestId('enableSSAO')
  )
})

vi.mock('@src/lib/zookeeper/applicationInstructions', () => ({
  defaultInstructions: 'instructions',
  instructionsChanged: 'changed',
  loadInstructionSettings: async () => ({ mode: 'append', text: 'saved' }),
  saveInstructionSettings: vi.fn(),
}))
test('keeps unsaved personal instructions while browsing categories', async () => {
  openSettings('#zookeeperInstructions')
  const input = await screen.findByLabelText('Personal instructions')
  fireEvent.change(input, { target: { value: 'unsaved text' } })
  fireEvent.click(screen.getByRole('button', { name: 'Modeling' }))
  expect(input).not.toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Zookeeper' }))
  expect(await screen.findByLabelText('Personal instructions')).toHaveValue(
    'unsaved text'
  )
})

test.each([false, true])(
  'shows a legacy project override on a user preference (read-only %s)',
  (readOnly) => {
    cursor.project = false
    try {
      render(
        <TestNavigation initialEntries={['/settings?tab=user#blinkingCursor']}>
          <SettingsNavigation>
            <AllSettingsFields
              level="user"
              projectPath="/project"
              projectReadOnly={readOnly}
            />
          </SettingsNavigation>
        </TestNavigation>
      )
      expect(screen.getByText('Overridden in this project')).toBeVisible()
      const clear = screen.getByRole('button', {
        name: 'Clear project override',
      })
      if (readOnly) expect(clear).toBeDisabled()
      else {
        fireEvent.click(clear)
        expect(edit).toHaveBeenCalledWith(
          'textEditor.blinkingCursor',
          'project',
          undefined
        )
      }
    } finally {
      cursor.project = undefined
    }
  }
)

test('reset clears a project override even when it matches the user setting', () => {
  unit.user = 'in'
  unit.project = 'in'
  try {
    render(
      <TestNavigation initialEntries={['/settings?tab=project#defaultUnit']}>
        <SettingsNavigation>
          <AllSettingsFields level="project" projectPath="/project" />
        </SettingsNavigation>
      </TestNavigation>
    )
    fireEvent.click(
      screen.getByRole('button', { name: /reset to user preference/i })
    )
    expect(edit).toHaveBeenCalledWith(
      'modeling.defaultUnit',
      'project',
      undefined
    )
  } finally {
    unit.user = undefined
    unit.project = undefined
  }
})
