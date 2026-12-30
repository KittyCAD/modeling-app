# Codex in Zoo Design Studio

This experimental desktop plugin uses the installed [Codex CLI](https://developers.openai.com/codex/cli/) and its ChatGPT sign-in. It starts disabled. The browser, cloud projects and historical project versions are unsupported.

1. Run `codex login status` in a terminal. If needed, use `codex login` and choose ChatGPT.
2. In the desktop app, enable **Settings > Plugins > Codex**.
3. Open a local KCL project. In the Zookeeper panel, change **Area type** to **Codex**. You can also add a separate Codex Area.
4. Ask for a change, such as “Make the cylinder 25 mm long.” Compare the proposed source with the original, then choose **Apply edit** or **Discard**. The editor handles execution, saving and Undo as usual.
5. Use **Recent chats** to continue a chat saved for this project folder. Use **New chat** for an independent conversation. Changing the Area type back to Zookeeper restores the usual composer.

## Data and scope

Sending a prompt includes the active KCL buffer, including unsaved edits, its relative path and up to ten Studio diagnostics. Use trusted projects. Codex runs with the project folder as its working directory and can read local files. The plugin requests a read-only sandbox and declines approval requests. Your Codex configuration and ChatGPT usage limits apply. Studio does not send these prompts to Zookeeper.

Codex stores the conversation, including file snapshots. The panel lists the latest 20 chats for the folder and displays text from up to 20 recent turns. Earlier suggestions in history cannot be applied. Changes require a fresh proposal against the open buffer. Review is limited to one file per request. A proposal is not a geometry check.

## Verification

Run `npm run test:unit -- src/lib/codex`. With a desktop build, `npm run test:e2e:desktop -- e2e/playwright/codex.spec.ts` checks activation, Area selection and removal without calling Codex. For a live check, open the cylinder sample, change the length from 10 to 25, apply it, undo it, then reopen the saved chat and ask about the previous length.
