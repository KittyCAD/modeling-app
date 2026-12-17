# Zookeeper welcomes, prompts and conversation

Start in `src/lib/zookeeper/components/`. Both Areas use `ZookeeperConversationWelcome.tsx` and the green focus glow described in [Workspace chrome](../SKILL.md#workspace-chrome). Identify the variant by Area type. The global composer can appear outside Home.

## Global composer (`home.composer`)

- In `HomeComposer.tsx` and `Composer.module.css`, center the welcome and field in a column sized to `min(39rem, 100cqi - 1.5rem)`. In short panes, let the welcome scroll independently so the prompt stays accessible.
- Use the `global` welcome. Align the 56px elephant on green (`bg-img-mel`) with the prompt’s left edge. To its right put “Hello there, I’m Zookeeper.” above “I can help you build, edit, analyze, and manufacture parametric CAD models.”
- Below the greeting, show Design a part, Review a design, Analyze geometry and Work from an image in that order. The analysis tip reads “Run engineering simulations or calculate physical properties.” Balance the text with icons above. Use four columns, two below 37rem of **welcome width**, and one below 18rem with icons beside the text.
- Play the animated Zoo wordmark in `ComposerLogo.tsx` once per app load. Stagger the controls and reserve the welcome’s space so the prompt stays still when the elephant appears. Skip the intro on focus, pointer press or reduced motion. Keep the first-focus sweep independent.
- In the field’s bottom left, group `HomeProjectPicker` with Attach. On the right, group the server-provided reasoning modes with dictation when available and Send. Wrap in narrow Areas. Preserve draft handoff, command suggestions and the project creation form.

## Shared prompt field

- In `ZookeeperPromptField.tsx` and `ZookeeperPromptField.module.css`, start with “What would you like to do?” and two lines. Grow on wrapping or line breaks, then scroll internally. The Home welcome field caps at four lines. Active conversations and Modeling set `--zookeeper-prompt-max-lines` to six.
- Match the 1px inset outline to Send’s `ml-green` in light mode. In dark mode, keep the leading edge bright and mix 52% green with 48% black for the trail and resting outline. Keep the header glow independent.
- Play the 1.6s sweep once per mounted composer. Illuminate the top left, feather both ends and accelerate clockwise travel and growth to half coverage at 800ms. Decelerate both until the ends meet at the bottom right. Clip the effect to the field. On refocus, even after interruption, show the settled outline immediately. Skip motion for reduced motion or forced colors.

## Project conversation (`ttc`)

Preserve the live controller, server-provided modes, keyboard handling and attachments. In `ZookeeperConversation.tsx`, place `NewChatButton` immediately left of the three-dot menu when present. Reuse the secondary `iconOnly` button from Recent Chats. Keep New chat scoped to the current project in Modeling and the new-project draft on Home. Leave export available.

- In `ZookeeperConversation.tsx` and `ZookeeperConversation.module.css`, keep the conversation scrollbar at the far right of the pane at every width. Follow the [Area margin guidance](../SKILL.md#scrollbars-and-area-margins) for the conversation and queue. Center messages, queue and prompt on the same 48rem column (768px maximum at the default font size). Apply thin, stable gutters on both edges of `.scroll` and `.queue`. Cap `.exchange > *` and `.queue > *` at `calc(min(100cqi, 48rem) - 1.5rem)` so the 12px side insets include the gutters. Avoid extra padding in ExchangeCard and keep Copy’s focus outline visible.
- In Modeling, center the default project welcome in an empty chat. Home previews keep the global welcome before the first send. Stack the 56px elephant above the project greeting and arrange the four illustrated tips vertically. Hide the welcome as soon as the first exchange appears. Keep it hidden in reopened history and restore it for a new empty chat.
- In `src/components/ExchangeCard.tsx`, center a quiet timestamp. Right-align the user’s bubble beside their avatar. Use `bg-ml-green/10`, rounded corners with a tighter lower right, and a width cap of `calc(100% / 1.618)` relative to the message row. Let short messages hug their text.
- Leave 48px from the user’s message or attachments to the Zookeeper header. Pair the 24px elephant logo on green with a 13px medium label. Leave 16px between the header, activity card and answer. Set replies directly on the pane, left-aligned at full column width, with a quiet Copy action below.

## Prompt and reasoning

- Start with “What would you like to do?” and switch to “Ask a follow-up…” or the queue hint as appropriate. Keep selection context, Attach, viewport capture and Zoodle on the left. Keep the mode picker, Cancel when running, and green Send or Queue on the right. Wrap the groups in narrow panes and keep the mode label visible when its icon drops away.
- Keep attachment previews and the queue independently scrollable, capped at 8rem and 25% of pane height respectively. Preserve Steer, Remove, migration and recovery actions when available.
- Keep the bordered activity card, centered progress and tool labels, elapsed time, warnings, and View/Hide activity. Preserve expanded details and legacy reasoning in `src/components/Thinking.tsx`.
- While running, keep the green border animation. In the collapsed card, pulse the **entire 4px gray bar** from opaque to transparent and back over 1.6s with ease-in-out. Use `.zk-activity-pulse` in `src/index.css`. Avoid directional shimmer here and leave the space above the prompt free of any extra progress line. Stop the pulse on completion.

## Motion and scrolling

Use `useConversationMotion.ts` for a newly submitted turn. Apply ease-in-out to opacity and transforms. Stagger the visual transitions without delaying incoming data. Opening a conversation, fetching older messages and updating a streaming reply should never replay the entrance.

| Start | Duration | Movement |
| --- | --- | --- |
| 0ms | 180ms | Fade the request up from behind the prompt. Measure the first rise from the viewport bottom. Later requests travel with the thread plus a 12px lift. |
| 90ms | 90ms / 125ms | Fade in the author over 90ms and scale the elephant from 45% to 100% over 125ms. |
| 190ms | 90ms | Fade in the shared reply container so replacing the placeholder with reasoning preserves the timing. |

- Ease automatic scrolling and shifts in short conversations over 160ms. Blend overlapping updates without restarting the motion on every incoming event. Yield immediately to manual scrolling. Preserve the visible exchange when prepending history.
- Before the prompt grows or the reader toggles View/Hide activity, record whether the thread is at the bottom (1px tolerance for rounding). If pinned, restore the bottom in a layout effect before paint. Keep short threads bottom-aligned as they cross into overflow. Preserve the reading position after even a small manual scroll up and give history anchoring priority. Reserve the 64px follow threshold for live activity.
- With reduced motion, show the settled content immediately, scroll directly, keep the running bar solid and skip the animated border.

## Check in Electron

Resize the global welcome across both breakpoints and check the four-line limit. In a project, try a new chat, a fast response, completion and reopened history. Toggle activity in a short thread that starts scrolling when expanded and in a long thread. Grow a draft through line seven. Repeat both checks after scrolling up slightly. Confirm Copy stays visible in the first case and the reading position holds in the second. Interrupt auto-scroll with the wheel and load older messages. Check a narrow pane and one wider than 48rem in both themes, including reduced motion. Use sample exchanges for visual checks and distinguish them from a live backend test.
