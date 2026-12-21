import { AllSettingsFields } from '@src/lib/settings/components/AllSettingsFields'
import { Setting } from '@src/lib/settings/Setting'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, test, vi } from 'vitest'

const send = vi.fn()
const unit = new Setting<string>({ defaultValue: 'mm', validate: () => true })
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    auth: {
      useAuthState: () => ({
        matches: (state: string) => state === 'loggedIn',
        context: { user: { id: 'test' } },
      }),
    },
    registry: { optional: () => undefined, get: () => [] },
    settings: {
      send,
      useSettings: () => ({
        app: {
          theme: new Setting({
            defaultValue: 'dark',
            validate: () => true,
            hideOnLevel: 'project',
          }),
          namedViews: new Setting({
            defaultValue: {},
            validate: () => true,
            hideOnLevel: 'user',
          }),
        },
        plugins: {
          slicer: new Setting({ defaultValue: false, validate: () => true }),
        },
        modeling: {
          enableSSAO: new Setting({
            defaultValue: true,
            validate: () => true,
            hideOnLevel: 'project',
          }),
          cameraOrbit: new Setting({
            defaultValue: 'spherical',
            validate: () => true,
            hideOnLevel: 'project',
          }),
          showSketchGrid: new Setting({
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
    <MemoryRouter initialEntries={[`/home/settings?tab=user${hash}`]}>
      <AllSettingsFields searchParamTab="user" projectPath={undefined} />
    </MemoryRouter>
  )
}

test('opens App and shows only the selected settings category', () => {
  openSettings()
  expect(screen.queryByRole('button', { name: /plugins/i })).toBeNull()
  expect(screen.getByRole('button', { name: /app/i })).toHaveAttribute(
    'aria-current',
    'true'
  )
  expect(screen.getByTestId('theme')).toBeVisible()
  expect(screen.queryByTestId('defaultUnit')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /modeling/i }))
  expect(screen.getByRole('button', { name: /modeling/i })).toHaveAttribute(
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

test('skips categories with only stored data when following a project category link', () => {
  render(
    <MemoryRouter initialEntries={['/settings?tab=project#category-app']}>
      <AllSettingsFields searchParamTab="project" projectPath="/project" />
    </MemoryRouter>
  )
  expect(screen.queryByRole('button', { name: /^app$/i })).toBeNull()
  expect(screen.getByRole('button', { name: /modeling/i })).toHaveAttribute(
    'aria-current',
    'true'
  )
  expect(screen.getByTestId('defaultUnit')).toBeVisible()
})

test('read-only projects still allow category navigation', () => {
  render(
    <MemoryRouter initialEntries={['/settings?tab=project#settings-about']}>
      <AllSettingsFields
        searchParamTab="project"
        projectPath="/project"
        projectReadOnly
      />
    </MemoryRouter>
  )
  fireEvent.click(screen.getByRole('button', { name: /modeling/i }))
  expect(screen.getByTestId('defaultUnit')).toBeVisible()
  expect(
    screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)
  ).toEqual(['Units', 'Grid & Snapping'])
  for (const input of screen.getAllByRole('textbox'))
    expect(input).toBeDisabled()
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
  fireEvent.click(screen.getByRole('button', { name: /modeling/i }))
  expect(input).not.toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: /zookeeper/i }))
  expect(await screen.findByLabelText('Personal instructions')).toHaveValue(
    'unsaved text'
  )
})

test('reset clears a project override even when it matches the user setting', () => {
  unit.user = 'in'
  unit.project = 'in'
  try {
    render(
      <MemoryRouter initialEntries={['/settings?tab=project#defaultUnit']}>
        <AllSettingsFields searchParamTab="project" projectPath="/project" />
      </MemoryRouter>
    )
    fireEvent.click(
      screen.getByRole('button', { name: /reset to user preference/i })
    )
    expect(send).toHaveBeenCalledWith({
      type: 'set.modeling.defaultUnit',
      data: { level: 'project', value: undefined },
    })
  } finally {
    unit.user = undefined
    unit.project = undefined
  }
})
