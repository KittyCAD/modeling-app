# Zookeeper in a project

Use this guide for the live conversation in `src/lib/zookeeper/components/`. Keep the existing controller, server-provided modes, keyboard handling and attachment actions intact during visual work. Home shares the prompt field and has its own controls and height limit.

## Conversation layout

- In `ZookeeperConversation.tsx` and `ZookeeperConversation.module.css`, keep the conversation scrollbar at the far right of the pane at every width. Follow the [Area margin guidance](../SKILL.md#scrollbars-and-area-margins) for the conversation and queue. Center messages, queue and prompt on the same 48rem column (768px maximum at the default font size). Count each scrollbar gutter toward the existing 12px message inset so a short pane keeps the same margins as a tall one.
- Center `ZookeeperConversationWelcome.tsx` in an empty chat. Pair the 56px elephant logo on green (`bg-img-mel`) with a short greeting and four illustrated tips. Hide the welcome as soon as the first exchange appears. Keep it hidden in reopened history and restore it for a new empty chat.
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
- When the prompt grows, keep the bottom pinned only if the reader was already there (1px tolerance for rounding). A small scroll upward must preserve their place. The separate 64px threshold for following live activity is too broad for prompt resizing.
- With reduced motion, show the settled content immediately, scroll directly, keep the running bar solid and skip the animated border.

## Check in Electron

Try a new chat, a fast response, expanded activity, completion and reopened history. Check a short thread and one with enough history to scroll. Grow a draft through line seven at the bottom, then repeat after scrolling up slightly. Confirm Copy stays visible in the first case and the reading position holds in the second. Interrupt auto-scroll with the wheel and load older messages. Check a narrow pane and one wider than 48rem in both themes, including reduced motion. Use sample exchanges for visual checks and distinguish them from a live backend test.
