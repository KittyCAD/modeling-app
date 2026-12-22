# Zookeeper welcomes, prompts and conversation

Start in `src/lib/zookeeper/components/`. Both Areas use `ZookeeperConversationWelcome.tsx` and the focus glow described in [Workspace chrome](../SKILL.md#workspace-chrome). Identify the variant by Area type. The global composer can appear outside Home.

## Chat color scheme

Use the user’s **Chat color scheme** in both Areas. Zookeeper Green is the default, with black text on filled actions. Zoo blue uses white text. Follow `src/semanticColors.css` and the root `data-chat-color-scheme` attribute. Use `text-chat` for the Area glow and prompt outline, the `zookeeper` button variant for Send and Queue, and `--chat-activity` for the moving reasoning accent. Use the transparent elephant over `bg-chat` through `.bg-img-mel` in `src/index.css`. Keep Stop a neutral secondary action.

## Recent Chats (`zookeeper.recent`)

- In `src/lib/designAreas/RecentChats.tsx` keep the compact search and New Chat toolbar. Truncate the medium project name and smaller `text-2` summary independently. Use `aria-current` and `bg-chat/10` for the active conversation. Give unread rows a bold title and an 8px `bg-chat` dot. Keep drafts identifiable alongside status.
- Use `ConversationStatusMark` with a readable label. Accent questions and unread completions with `text-chat`, keep errors destructive and ordinary statuses quiet. Preserve queued counts. For working chats use the 14px rounded `.workingChase` stroke in `DesignAreas.module.css`, a 2s linear circuit in the chat accent. Keep the mark visible without motion.
- For an empty list, center the 40px muted chat icon, “No recent chats” and a medium `zookeeper` New Chat button. Keep loading and no matches distinct. Start New Chat in the current tab and focus the intended first prompt, even if the Area mounts asynchronously. Test two panes so focus stays in the correct workspace.

## Welcome and announcements

- Use `ZookeeperConversationWelcome.tsx` for both welcomes. Keep the 72px rounded elephant beside the global greeting and above the centered project greeting. Preserve the project-specific copy. Keep the welcome out of populated threads.
- Below “Here's what's new in Zoo” use a rounded `bg-chat/5` panel with a soft `shadow-chat/25` and a small ghost dismiss button at the upper right. Keep the blue NEW label for “Simulations on Pro”. Reuse compact `AnalysisStarters` to populate and focus the live draft without sending. Preserve the feed variant’s own scroll, loading, error and empty states.
- Reserve the 9.5rem panel height and 1rem gap. Follow `ZookeeperConversationWelcome.module.css` for shorter composers. On dismissal hide the intro and panel from assistive technology, make the panel inert and focus the greeting without scrolling. Fade out over 140ms and recenter the greeting over 260ms after 80ms. Keep the prompt stationary and dismissal local to the welcome.

## Global composer (`home.composer`)

- In `HomeComposer.tsx` and `Composer.module.css`, center the welcome and field in a column sized to `min(39rem, 100cqi - 1.5rem)`. Align the elephant with the field’s left edge. In short panes, let the welcome scroll independently so the prompt stays accessible.
- On cold launch, play the centered Zoo wordmark once. In `ComposerLogo.tsx` slide it upward and bring the welcome column in from below over a combined 680ms. Split time in proportion to measured travel so speed matches at the handoff. Begin the prompt sweep 140ms before settling. Skip the intro on focus, pointer press or reduced motion.
- In the field’s bottom left, group `HomeProjectPicker` with Attach. On the right, group the server-provided reasoning modes with dictation when available and Send. Wrap in narrow Areas. Preserve draft handoff, command suggestions and the project creation form.

## Shared prompt field

- In `ZookeeperPromptField.tsx` and `ZookeeperPromptField.module.css`, start with “What would you like to do?” and two lines. Grow on wrapping or line breaks, then scroll internally. The Home welcome field caps at four lines. Active conversations and Modeling set `--zookeeper-prompt-max-lines` to six.
- Keep the `bg-2` fill steady. Clip the 1px inset outline to the field. Keep the Area header glow independent. After the effect fades, leave the caret visible.
- Reserve the 1.6s clockwise sweep for the cold-launch handoff via `onIntroSweepEnd`. Feather both ends and fade out over 240ms. In dark mode mix the trail with 48% black. Opening a new chat or remounting a field should never replay the intro sweep.
- Pulse once on every `textarea:focus-visible`, including first focus. Peak at 33% opacity at 40% of the 480ms ease-in-out animation, then return to zero. Skip the sweep and pulse for app or system reduced motion and forced colors.

## Project conversation (`ttc`)

Preserve the live controller, server-provided modes, keyboard handling and attachments. In `ZookeeperConversation.tsx`, place `NewChatButton` immediately left of the three-dot menu when present. Reuse the secondary `iconOnly` button from Recent Chats. Keep New chat scoped to the current project in Modeling and the new-project draft on Home. Leave export available.

- In `ZookeeperConversation.tsx` and `ZookeeperConversation.module.css`, keep the conversation scrollbar at the far right of the pane at every width. Follow the [Area margin guidance](../SKILL.md#scrollbars-and-area-margins) for the conversation and queue. Center messages, queue and prompt on the same 48rem column (768px maximum at the default font size). Apply thin, stable gutters on both edges of `.scroll` and `.queue`. Cap `.exchange > *` and `.queue > *` at `calc(min(100cqi, 48rem) - 1.5rem)` so the 12px side insets include the gutters. Avoid extra padding in ExchangeCard and keep Copy’s focus outline visible.
- In Modeling, center the default project welcome in an empty chat. Home previews keep the global welcome before the first send. Hide the welcome as soon as the first exchange appears. Keep it hidden in reopened history and restore it for a new empty chat.
- In `src/components/ExchangeCard.tsx`, center the quiet timestamp and right-align the user’s message and attachments. Let short bubbles hug the text and cap width at `calc(100% / 1.618)` of the row. Use `rounded-xl rounded-br-sm bg-chat/10` with a subtle 1px inset edge (`ring-1 ring-inset ring-chat/20`) to preserve layout.
- Omit both avatars and the Zookeeper author heading from the transcript. Leave 24px between the request block and reply, and 16px between activity and the answer. Set answers directly on the pane, left-aligned at full column width.
- Reserve Copy’s space below each reply. On fine pointers with hover, hide it with opacity until its own `[data-zookeeper-reply]` block is hovered or the button has visible keyboard focus. Keep it visible while moving onto Copy and on touch devices. Scope the rule to `[data-zookeeper-copy]` in `ZookeeperConversation.module.css` so other actions stay visible.

## Prompt and reasoning

- Start with “What would you like to do?” and switch to “Ask a follow-up…” or the queue hint as appropriate. Keep selection context, Attach, viewport capture and Zoodle on the left. Keep the mode picker, Cancel when running, and Send or Queue on the right. Wrap the groups in narrow panes and keep the mode label visible when its icon drops away.
- Keep attachment previews and the queue independently scrollable, capped at 8rem and 25% of pane height respectively. Preserve Steer, Remove, migration and recovery actions when available.
- Give collapsed and expanded activity cards a rounded `bg-2` surface with `text-2`. Keep the fill on hover. Preserve centered progress and tool labels, elapsed time, warnings, View/Hide activity and expanded details. Carry the neutral fill through legacy reasoning in `src/components/Thinking.tsx` and its toggle.
- While running, match the 1px base border to the fill (`border !border-bg-2`) even on hover. Only the moving accent should stand out. Keep `.zk-activity-card-running` in `src/index.css` with a 3s linear circuit. Zoo blue adds a soft glow. Zookeeper Green uses the moving stroke alone.
- In the collapsed running card, pulse the entire 4px gray bar (`.zk-activity-pulse`) from opaque to transparent and back over 1.6s ease-in-out. Keep the space above the prompt clear. On completion, remove the pulse, glow and border (`border-0`). Retain the same fill when reopened.

## Motion and scrolling

Use `useHomeChatTransition.ts` for the shift between welcome and chat. Measure the prompt before and after navigation and translate its column between those positions over 320ms ease-in-out. Preserve the thread’s scroll position.

- On first send or opening a chat from the welcome, slide the prompt down. Fade the greeting out 24px upward over 150ms. Fade the thread in from below over 320ms, rising by 10% of pane height up to 64px. Clip it above the moving prompt.
- When returning to New chat on Home, slide the prompt back to center. In `Composer.module.css`, fade the outgoing thread down 32px over 150ms. After 80ms, fade the greeting in from 24px above over 220ms. Allow navigation to finish even if the View Transition is skipped.

Use `useConversationMotion.ts` for a newly submitted turn. Apply ease-in-out to opacity and transforms without delaying incoming data. Opening history, prepending older messages and streaming updates should never replay the individual turn entrance.

| Start | Duration | Movement |
| --- | --- | --- |
| 0ms | 180ms | Fade the request up from behind the prompt. Measure the first rise from the viewport bottom. Later requests travel with the thread plus a 12px lift. |
| 90ms | 90ms | Fade in the shared reply container so replacing the placeholder with reasoning preserves the timing. |

- Ease automatic scrolling and shifts in short conversations over 160ms. Blend overlapping updates without restarting the motion on every incoming event. Yield immediately to manual scrolling. Preserve the visible exchange when prepending history.
- Before the prompt grows or the reader toggles View/Hide activity, record whether the thread is at the bottom (1px tolerance for rounding). If pinned, restore the bottom in a layout effect before paint. Keep short threads bottom-aligned as they cross into overflow. Preserve the reading position after even a small manual scroll up and give history anchoring priority. Reserve the 64px follow threshold for live activity.
- Honor both the app’s Reduce Motion setting and the system preference. Show settled content immediately, scroll directly, keep the running bar solid and skip the border animation.

## Verification

- Check cold launch, an interrupted intro and repeated focus in both composers. Verify the four-line Home limit. Try a simulation starter and dismiss the panel in a short pane. Check that focus, draft and prompt position survive. Verify active, unread, working, waiting and empty Recent Chats in both color schemes.
- Check a first send, fast reply, reopened chat and New chat. Compare running and completed activity, collapsed and expanded, including hover. Move between two replies and Tab to Copy. Confirm only the relevant control appears on desktop and the next message stays put.
- Try a short thread that starts scrolling when expanded and a long thread. Toggle activity and grow a draft through line seven, first pinned to the bottom and then scrolled up slightly. Check bottom alignment and reading position respectively. Interrupt auto-scroll with the wheel and load older messages.
- Check a narrow pane and one wider than 48rem, both themes and chat schemes, and app and system reduced motion. See `e2e/playwright/composer.spec.ts` and `e2e/playwright/zookeeper-application.spec.ts` for focus, Copy, reasoning and transition checks. Distinguish mocked exchanges from live backend tests.
