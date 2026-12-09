// Does not matter what labels belong to what type. I only split these into some internal types to easily parse
// what labels should belong to what grouping
import type { paneMenuItems, workspaceMenuItems } from '@src/menu/layoutMenu'
import type { Menu, MenuItemConstructorOptions } from 'electron'
import type {
  EXPORT_MODEL_LABEL,
  EXPORT_PROJECT_ARCHIVE_LABEL,
} from '@src/lib/constants'

type HeaderLabel =
  | 'File'
  | 'Edit'
  | 'Options'
  | 'Window'
  | 'Utility'
  | 'Help'
  | 'View'

type FileRoleLabel =
  | 'Open Project'
  | 'Create Project'
  | 'Duplicate Project'
  | 'New Window'
  | 'Import File from URL'
  | 'Preferences'
  | 'User Settings'
  | 'Keybindings'
  | 'Sign Out'
  | 'Theme'
  | typeof EXPORT_MODEL_LABEL
  | typeof EXPORT_PROJECT_ARCHIVE_LABEL
  | 'Create New File'
  | 'Create New Folder'
  | 'Share Part via Zoo Link'
  | 'Project Settings'
  | 'Add File to Project'
  | 'User Default Units'

type EditRoleLabel =
  | 'Rename Project'
  | 'Delete Project'
  | 'Manage Project Libraries'
  | 'Undo'
  | 'Redo'
  | 'Speech'
  | 'Edit Parameter'
  | 'Format Code'

type HelpRoleLabel =
  | 'Report a Bug'
  | 'Request a Feature'
  | 'Ask the Community Discord'
  | 'Ask the Community Discourse'
  | 'KCL Code Samples'
  | 'KCL Docs'
  | 'Replay Onboarding Tutorial'
  | 'Show Release Notes'
  | 'Check for Updates'
  | 'Manage Account'
  | 'Show All Commands'

type ViewRoleLabel =
  | 'Command Palette...'
  | 'Appearance'
  | 'Panes'
  | 'Workspace'
  | (typeof paneMenuItems)[number]['label']
  | (typeof workspaceMenuItems)[number]['label']
  | 'Standard Views'
  | 'Orthographic View'
  | 'Perspective View'
  | 'Right View'
  | 'Back View'
  | 'Top View'
  | 'Left View'
  | 'Front View'
  | 'Bottom View'
  | 'Reset View'
  | 'Center View on Selection'
  | 'Named Views'
  | 'Create Named View (Legacy)'
  | 'Load Named View (Legacy)'
  | 'Delete Named View (Legacy)'

type DesignRoleLabel =
  | 'Design'
  | 'Create a Parameter'
  | 'Import from Project File'
  | 'Start Sketch'
  | 'Create an Offset Plane'
  | 'Create a Helix'
  | 'Create an Additive Feature'
  | 'Extrude'
  | 'Revolve'
  | 'Sweep'
  | 'Loft'
  | 'Apply Modification Feature'
  | 'Fillet'
  | 'Chamfer'
  | 'Shell'

// Only export the union of all the internal types since they are all labels
// The internal types are only for readability within the file
export type ZooLabel =
  | HeaderLabel
  | FileRoleLabel
  | EditRoleLabel
  | HelpRoleLabel
  | ViewRoleLabel
  | DesignRoleLabel

// Extend the interface with additional custom properties
export interface ZooMenuItemConstructorOptions
  extends MenuItemConstructorOptions {
  label?: ZooLabel
  submenu?: ZooMenuItemConstructorOptions[] | Menu
}
