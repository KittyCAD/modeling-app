---
name: style-for-plankton
description: Style or review Zoo Design Studio (ZDS) Workspace Areas and shared workspace chrome in modeling-app. Use for visual hierarchy, ActionButton variants, spacing, scrollbar margins, responsive lists, search and sort controls, thumbnails, empty states, dark mode contrast, focus behavior, and Zookeeper chat layout, motion and scrolling.
---

# Style for Plankton

Start with the closest existing Area and its rendered states. Identify which element owns the visual problem before editing. For example, excess margins in a wide list can come from a content width cap, uneven edges from scrollbar space, and a header border from the parent tile outline.

Paths below are relative to the active modeling-app checkout. Follow its current tokens and components when they evolve. Treat the measurements here as baselines for comparable layouts. Preserve the user's explicit design choices.

## Choose where to change the UI

- For one Area, keep styles with its feature. Compare `src/lib/designAreas/Design.tsx`, `DesignAreas.tsx`, and `DesignAreas.module.css` for lists and empty states, `RecentChats.tsx` for compact previews, and `Composer.tsx` for the Home Zookeeper prompt.
- For a new Area or changes to its binding, use the repo's `author-area` guidance. Use `design-with-plankton` for contribution and resource ownership. Preserve stable Area IDs, saved layouts, per-instance state, and existing commands during visual work. Keep visual demos local to each instance.
- Change shared chrome or button defaults only when the request has that scope. For a new visual direction, show a representative Area first and consult the user on broad choices before rolling it out across the app.

## Workspace chrome

Inspect `src/lib/workspaces/geometry.ts`, `AreaHeader.module.css`, `WorkspaceHost.tsx`, `WorkspaceTabs.tsx`, and `src/lib/searchablePicker/SearchablePicker.tsx`.

- Match outer Workspace padding to the interior gutter (4px). Use shared geometry for the 12px Area radius, drag previews and snapping. Preserve the larger invisible resize target. Keep expanded Areas and their headers free of inset outlines. Reserve the faint inset outline (4% black in light mode, 5% white in dark mode) for collapsed rails and preview tiles.
- Use the same canvas color for gutters, dividers and the active tab base. In dark mode the canvas (`#222325`) is lighter than the Area fill (about `#1A1A1A`). In light mode the canvas (`#E4E5E6`) is darker than the Area fill. Match the dark Arrange grid cells to the Area fill.
- Keep the active tab's rounded top corners and curved joins into the gutter. Fade the 5% Zoo Blue tint and 1px blue border at 30% opacity toward the open bottom edge.
- Keep the 36px Area header continuous with the body, without a solid fill or bottom divider. Fade the neutral gradient to transparent from 2% opacity on unfocused dark headers and 3% on focused dark headers and all light headers. Give collapsed rails and auto-revealed overlay headers a `bg-default` surface for readability.
- Use a 13px medium title with slightly tighter tracking (−0.01em). Size the idle picker to the label so its subdued caret sits next to the title. Truncate long titles, brighten the caret on hover or focus, and let the field expand for search.
- When focus enters an Area, add a faint Zoo Blue glow along its upper edge. Keep the focused control's own visible ring. On fine pointers with hover, fade in the collapse control on Area hover or focus within. Reserve its space and keep it visible on touch devices.
- Use short transitions for feedback (140ms for the focus glow, collapse control and list hover, 150ms for picker feedback). Respect reduced motion and avoid animating layout dimensions.
- Let the host supply the title, icon, picker and collapse affordance. Avoid a second title in the body. Put header actions such as a requested demo toggle in `AreaMenu`. Keep task controls in the body.

## Scrollbars and Area margins

- Let the native scroll viewport span the Area so the scrollbar sits at the outside edge. Center the content inside it. The host reveals scrollbars on scroll and fades them after inactivity. Preserve reduced-motion and forced-color behavior. Avoid per-Area timers or permanently hiding scrollbars.
- For vertically scrolling lists, grids and conversations, use `scrollbar-width: thin` and `scrollbar-gutter: stable both-edges` on the element that actually scrolls. Apply this at narrow widths too. A faded scrollbar can still occupy space.
- Use the existing left inset as the target on both sides. Count the gutter toward that inset. Center the content with `margin-inline: auto` and size it from the outer Area container. Let a wider native gutter set the minimum inset on both sides. Avoid hard-coded scrollbar widths, which vary by platform and can be zero for overlay scrollbars.
- See `.shortcutScroll` and `.shortcuts` in `src/lib/designAreas/DesignAreas.module.css`. Interface caps its grid at `calc(min(100cqi, 52rem) - 2 * var(--content-inset))` and removes inline padding from the grid. For pinned toolbars, see how `.listArea` extends the list to the edges and centers each row.
- Measure the left and right margins from the Area edges to the content. Hold width constant and vary height until scrolling starts and stops. Check a narrow pane, each column transition and a pane wider than the content cap. The content should stay centered and aligned with pinned controls.

## Dark mode and neutral contrast

Use light mode as the reference for the visual weight of grays. Compare the same control in the same state against its actual background. When tuning neutrals, preserve the Area fill, gutters, primary text, light theme and saturated accents such as Zoo Blue, Zookeeper green and job status colors.

Follow `docs/design-system/appearance.md`. Check the Workspace overrides in `src/lib/workspaces/AreaHeader.module.css` alongside the defaults in `src/semanticColors.css`. Keep dark adjustments scoped to Areas and collapsed rails. Reuse the semantic utilities so each component inherits the right values.

| Role | Dark Workspace treatment | Light contrast | Dark contrast |
| --- | --- | ---: | ---: |
| Secondary button fill, field fill, row and Area title hover | `bg-2` at 26% OKLCH lightness | 1.11:1 | 1.12:1 |
| Secondary, ghost and icon button hover | `bg-3` at 32.5% OKLCH lightness | 1.38:1 | 1.40:1 |
| Secondary labels and icons | `text-2` using chalkboard-50 | 6.32:1 | 7.12:1 |

These approximate ratios compare each role with a plain Area background. Use the fill ratios for visual comparison only. Check text, icons and focus indicators separately against the surfaces directly behind them, including on hover and press.

- Keep tertiary text quieter with `text-3` (chalkboard-60). Use `b-4` and `b-5` for neutral edges (33% and 26% dark OKLCH lightness). Use `b-4/50` for a faint separator where needed.
- Keep Area titles transparent at rest. Preserve the separate Zoo Blue focus glow and visible keyboard focus.
- Compare rendered states in both themes. Useful checks include Interface buttons, Recent Chats previews, Design rows and sort controls, the Area picker and the Zookeeper field. Check portaled menus separately because they may inherit the global palette.

## Buttons

Use background contrast to define buttons. Reserve gradients and decorative emphasis for intentional focal points.

Use `src/components/ActionButton.tsx` with an explicit `variant`. Omitting it selects legacy styling. Check `actionButtonStyles.ts` and `ActionButton.module.css` before adding overrides.

| Role | Treatment |
| --- | --- |
| `primary` | Zoo Blue with white text for the main action. Use the shared contrast-adjusted fill. |
| `secondary` | Grey for supporting actions and equal peers. Interface gives all six destinations equal weight. |
| `secondary` with `iconOnly` | Transparent at rest. Preserve a square hit target and hover fill. Apply the same behavior when a labeled button collapses via CSS using `--secondary-button-bg: transparent`. |
| `ghost` | Quiet controls such as sort direction and preview toggles. |
| `zookeeper` | Green with dark foreground for a key AI action such as Send. |
| `destructive` | Reserve for destructive actions. |

Use `sm` (28px) for dense toolbars, `md` (32px) for ordinary and empty-state actions, and `lg` (40px) for larger targets. Keep the shared 6px radius, hover, pressed, disabled and focus-visible states. Give icon buttons an accessible name, hide decorative icons from assistive tech, and keep the primary fill when labels collapse. Keep DOM and visual order aligned.

## Zookeeper prompts and conversation

For the live project pane, read [Zookeeper in a project](references/zookeeper.md) before changing message layout, reasoning indicators, prompt controls, animations or scroll behavior. Keep the scrollbar at the pane edge and the content centered. Animate new turns only and yield to manual scrolling.

- Home and project chat share `src/lib/zookeeper/components/ZookeeperPromptField.tsx` and `ZookeeperPromptField.module.css`. Start at two lines and grow with wrapping or explicit line breaks before scrolling internally. Home caps at four lines. Project chat sets `--zookeeper-prompt-max-lines` to six.
- In Home’s `src/lib/designAreas/Composer.tsx`, use the inline `SearchablePicker` for project and mode. Group the project picker with Attach on the left and the mode picker with Voice and Send on the right. Let the groups wrap inside narrow prompts. Keep these visual controls separate from live project actions.
- Match the shared 1px inset focus outline to Send’s `ml-green` in light mode. In dark mode, use that green for the leading edge and mix 52% green with 48% black for the trail and resting outline. Keep the Area’s blue focus glow independent.
- Play the 1.6s clockwise sweep only on the first prompt focus per mounted composer. Start at the top left, accelerate growth and travel to half coverage at 800ms, then slow both until the ends meet at the bottom right. Clip the effect to the field to prevent scrollbars or layout shifts. Show the settled outline immediately on refocus, even after an interrupted sweep, and skip motion for reduced motion or forced colors.

## List toolbars

- Reuse `src/lib/designAreas/ListSort.tsx` and `ListSearch.tsx`. In Design and Manufacturing, keep the visual and Tab order aligned from left to right. Place the ghost direction button first, then the sort dropdown with its chevron, the search field and the actions. Keep the two sort controls transparent at rest with separate hover states. Default to Recent and name the direction button for the action it performs.
- Keep search visible on populated lists. Use a 28px rounded `bg-2` field with a leading magnifier. Filter as the user types, ignoring case and surrounding spaces. Escape clears a nonempty query and keeps focus in the field. Preserve the selected sort and return the list to the top on a query change.
- Match the text people can read in each row, including formatted dates, counts and fallback labels. Design searches project names and titles, Last Edited, file count, Local or Cloud and sync status. Manufacturing searches job number, name, Submitted, Last Updated and status. Recent Chats searches titles and previews, with New Chat aligned at the right of the field.
- Let Area width determine button layout. Keep icons and labels while they fit, hide icons first, then use icon buttons with accessible names at narrow widths. Typing or focusing search should leave the action buttons in place. Test with Alphabetical selected because it needs more room than Recent.
- Keep the primary action at the far right. Design uses Duplicate Project, Import Project, Create Project. Manufacturing uses Manufacturing Portal, Submit a New Job.

## Lists that resize with the Area

Use container queries on the Area's available space. Two copies can have different widths on the same screen.

- Let data lists fill wide Areas. Use a bounded measure for focused content such as the Zookeeper prompt. For compact lists, start with 10px horizontal and 6px vertical insets and a 4px gap. Keep the toolbar pinned above a scrolling list using grid rows `auto minmax(0, 1fr)`. Let long lists scroll without an arbitrary display limit.
- Stack date labels in `text-2` above the values in the default text color. Use `text-xs tabular-nums` for both lines. Design uses Last Edited. Manufacturing uses Submitted and Last Updated.
- Keep row margins even. Put breathing room inside the row, especially after the last value. Match thumbnail left, top and bottom insets (4px). In Design and Manufacturing, omit row dividers. Use spacing, rounded hover surfaces (10px), medium-weight names and smaller secondary metadata to distinguish entries. Keep thumbnails proportional.
- Keep useful information as width shrinks. Design's wide order is thumbnail, name, edited date, file count, location. Below 41rem the date moves under the name. Below 30rem count stacks above location. Below 23rem details stack beside the image. Below 17rem place the full-width 4:3 thumbnail above all text. Grow rows with their content and keep the image visible. Use these transitions where the content needs them.
- Manufacturing stacks the job number above the name beside the image, followed by both dates and the status at right. Pair color with an icon and text. In review is amber, In production blue, Shipped green. Move the badge below the details as space tightens. In the vertical layout preserve the original left-to-right reading order from top to bottom.

## Empty states and verification

For a truly empty list, remove irrelevant sort, search and duplicate controls. Center a muted 40px Area icon, short medium-weight heading and relevant actions with 12px gaps. Put the primary action first and secondary next, wrapping into a centered stack when narrow. Keep loading and zero search results distinct. Leave search available to clear an unmatched query.

For header changes, check picker search, collapse and expand, auto-hide, touch and reduced motion. Inspect light and dark themes, keyboard focus, hover, text contrast, long names and real scroll overflow. Resize across the affected breakpoints, including a short Area, a very narrow column and a wide split. Check that input, selection and focus survive resizing. Confirm that pinned controls stay visible and rows do not shift when scrolling starts.

Run relevant tests and the repository checks in `CONTRIBUTING.md`. For visual work, show contrasting widths when useful and identify any sample data, simulated behavior or unverified states.
