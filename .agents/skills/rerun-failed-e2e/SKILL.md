---
name: rerun-failed-e2e
description: Reproduce a modeling-app branch’s failing Playwright tests locally using Zoo’s test analysis bot. Use when investigating failed web or desktop E2E shards.
---

# Rerun failed E2E tests

Get the PR head branch and commit from GitHub. Check that the local build includes the changes under investigation, including generated WASM and the Electron renderer when relevant. The bot tracks a branch and can include results from earlier commits or other platforms.

Run the following in Bash from the repository root. Set `branch` to the published head when working on a local repair branch. The bot can wrap the pattern in literal single quotes. Strip only that pair and pass the result as one argument. Never evaluate the response as shell code.

```bash
branch=$(git branch --show-current)
failed_tests() {
  local pattern
  test -n "$branch" || return 1
  pattern=$(curl -fsS --max-time 30 --get \
    https://test-analysis-bot.corp.zoo.dev/projects/KittyCAD/modeling-app/results/regex \
    --data-urlencode show=fails --data-urlencode "branch=$branch") || return 1
  if [[ $pattern == \'*\' ]]; then
    pattern=${pattern:1:${#pattern}-2}
  fi
  [[ -n $pattern && $pattern != "<"* ]] || return 1
  npm run "test:e2e:$1" -- --grep="(?=.*@$1\\b)(?:.*)(?:$pattern)" "${@:2}"
}
failed_tests web --list
failed_tests desktop --list
```

Compare both lists with the failed cases in the latest GitHub Actions attempt. The explicit tag keeps the platform filter when the extra grep replaces the package script’s default. If the endpoint is unavailable, the list is empty, or a case is missing, use the file and test title from the shard report. Confirm line numbers against the current checkout.

Run `failed_tests web --retries=0` and `failed_tests desktop --retries=0` for the affected platforms. Pass additional Playwright options as needed. Reproduce failures in isolation and in their original order when shared state is suspect. Report which cases ran, which passed on retry, and any differences from CI.
