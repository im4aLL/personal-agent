# Changelog

## 1.12.0

### Features
- Add `createImage` and `createSvg` agent tools: tool-capable models can generate images via a configurable provider in Settings > Tool and create sanitized inline SVG previews with one-click SVG and PNG downloads (`b3a11e0`)
- Add 9 curated dark color themes (Merino Dark, Cobalt Foundry, Misty Forest, Charcoal Atelier, Velvet Dusk, Petrol Lagoon, Ember Hollow, Nocturne Rose, and Static Noir) alongside Default Light/Dark/System mode in Settings > Appearance, persisted in `localStorage` with pre-paint application (`b1eb4cf`)
- Add inline conversation title editing in the chat header, a responsive header action menu, and a full-size image lightbox for message attachments (`7f98422`)
- Add a global `Cmd/Ctrl+K` shortcut to focus sidebar search and a theme toggle in the sidebar (`860c978`)
- Add a GitHub Actions release workflow for multi-platform builds (`.github/workflows/release.yml`) (`db998d0`)

### Fixes
- Report an empty-response error when a completed stream produces no text instead of leaving an empty assistant bubble (`ab15fdc`)
- Route `commandcode.ai` provider requests through the Rust proxy and send a per-conversation `CommandCode-Session-Id` header (`98be82d`)
- Fix horizontal overflow in markdown tables and the message list (`2fe8ca2`)

### Improvements
- Remove the 8-step tool-call cap per turn so multi-step tool runs can complete without artificial limits (`ab15fdc`)
- Auto-activate user instructions by default and allow enabling or disabling multiple instructions independently (`838a31e`)
- Improve chat screen layout density and visible content area, enable macOS overlay titlebar, and tighten sidebar item and collapsed date-group spacing (`9d532b3`, `014fdd2`, `139aba2`)
- Bundle IBM Plex Mono for code blocks and polish sidebar search, settings, and accessibility (`2fe8ca2`, `860c978`)

## 1.11.0

### Features
- Add conversation forking: fork an entire conversation or branch a new one from any message, with regenerated ids, sequential timestamps, and a remapped summary (`5720584`)
- Add a message queue: follow-ups sent while the assistant is generating wait in the composer, drain automatically after a successful turn, and stay queued after a stop for an explicit Resume (`a37b5a7`)
- Add session usage metering: the composer indicator shows the last completed turn plus the growing session total, and the header opens a per-conversation and per-session token breakdown (`1b616a0`)
- Add conversation export: save any conversation as a Markdown file through a save dialog (`10beca4`)
- Add the `spawnSubagent` tool, which delegates a self-contained task to a nested model run and opens an app-wide approval dialog that the `Auto-approve subagents` switch in Settings > Tool can skip (`a55835f`)
- Add agent memory forgetting: the `forget` tool deletes exactly one memory by id, Settings > Preferences lists stored memories with per-row forget and scoped clear, and the `Allow agent to forget memories` switch gates tool-initiated deletion (`de69f23`)
- Show conversation activity in the sidebar: a per-conversation thinking, streaming, or tool indicator that survives switching conversations (`9c3dcd1`)
- Show a tool-call count on every assistant turn with an expandable per-call list of names, states, and errors (`5b214e4`)

### Fixes
- Stop truncating long thinking phases: a stream that closes without a finish reason is retried, the longest partial output is restored when every attempt is interrupted, and an output-limit stop is reported as an error instead of a complete answer (`fdcd66b`)
- Replace the composer's one-shot subagent and forgetting toggles with persistent Settings switches read at the start of every turn, so sent, queued, regenerated, edited, and retried messages all use the current setting (`f42b5f6`)

### Improvements
- Base the context usage indicator on the provider-reported tokens of the last completed turn plus an estimate for newer messages and the unsent draft, falling back to a full estimate when no usable record exists (`f42b5f6`)
- Refine the Android build: respect the sidebar safe area, update the launcher icon, and adjust the mobile layout (`e95fd72`, `a300c1f`, `dfdc968`)

## 1.10.0

### Features
- Add model search to the provider list, with the enable/disable all toggle scoped to the currently filtered models (`c6ed0e7`)

### Fixes
- Retry interrupted streams: treat a proxy stream that stalls with no data for 120s and a provider connection that closes before any output as retryable, and clear partial output before each retry so text and reasoning are not duplicated (`c6ed0e7`)

### Improvements
- Make the UI responsive on small screens: settings navigation and panels stack vertically, provider actions collapse into a menu, and the chat input selectors and actions reflow (`63df6b3`)

## 1.9.0

### Fixes
- Fix message bubble output collapsing: single newlines in plain prose now render as line breaks, and unfenced directory trees and bare JSON blocks are auto-fenced as code blocks so indentation is preserved (`d30e845`)
- Fix language-less multiline code rendering inline instead of as a block with copy button, and recognize language tags containing `+`/`-` (`d30e845`)
- Keep hr and table dividers visible on bubble backgrounds in light and dark mode, and restore spacing between headings and tables (`d30e845`)
- Tweak message input display: truncate the model and thinking selectors to fixed widths, tighten input padding, drop the footer disclaimer (`d30e845`)

## 1.8.0

### Features
- Add opt-in agent memory: the agent can remember durable facts (name, preferences, decisions) and recall them across conversations via `remember` and `recall` tools, with a Preferences settings section (master switch off by default, short-term/long-term toggles, token-capped recall, clear memories) and a schema v8 `memories` table (`5cd71d0`)

## 1.7.0

### Features
- Add create-pdf agent tool: agents can generate a formatted PDF (title plus light-markdown body via `lopdf`) and save it through a save dialog, with a "PDF creation" toggle in Web Search settings (`7473304`)
- Switch PDF text extraction from `pdf-extract` to `pdf-inspector`, returning extracted markdown with clearer errors for password-protected and scanned PDFs (`0b54800`)

### Fixes
- Make reasoning transient: stop persisting reasoning to the messages table (schema v7 drops the `reasoning` column) and serialize concurrent migration runs (`7ec41c0`)

## 1.6.0

### Fixes
- Fix Opencode Go requests failing with HTTP 400 MissingSessionID: send a stable `x-opencode-session` per conversation and a `personal-agent` User-Agent, routing Go traffic through the Rust proxy (`d2a40cd`)
- Send the `personal-agent` User-Agent on every provider request, sourced dynamically from the app version (`d2a40cd`)

## 1.5.0

### Features
- Add show/hide message icons toggle to appearance settings (`d7cbc20`)
- Fix copy-to-clipboard for code blocks and fix code block overflow (`fc2e1e3`)
- Fix chat header truncation and shrink button group (`612bf7d`)

### Fixes
- Fix Windows 1.4.0 build (`db28afd`)

## 1.4.0

### Features
- Add PDF attachment text extraction so PDF attachments are sent to models as extracted text (`35280dd`)
- Give the chat area more room and adjust the native menu; fix provider list sync (`00a8852`)

## 1.3.0

### Features
- Add context token estimator with a live context-usage indicator in the message input footer (`adcad13`, `14f67fa`)
- Persist per-conversation summaries with a `summarized_up_to_id` cutoff via a new schema migration (`974b43a`)
- Implement automatic context compaction: summarize older turns once a conversation approaches its model's context window, keeping a raw tail unsummarized (`9f0b590`)
- Add a manual "Compact" button and resolve real context windows from provider model metadata (`b8bd005`)
- Invalidate a conversation's persisted summary automatically when an edit or regenerate touches the already-summarized region (`7953788`)

## 1.2.0

### Features
- Add Google and DuckDuckGo search window tools that open dedicated webview windows for manual searching, with result scraping and fetch chaining (`8a7c794`)
  - Injects a floating "Done - send results" button into both search engines for collecting visible result links
  - Handles Google redirect URLs and DuckDuckGo `uddg` redirect URLs transparently
  - Falls back to returning visible page text when no result links can be parsed
  - Includes settings toggles for both search providers in the Web Search settings tab
- Update fetch-url tool description to guide agents to chain fetches after search window results

## 1.1.0

### Features
- Add web search and URL fetch tools, with provider settings UI for configuring web search (`59816c5`)
- Add agent sync script (`ai/scripts/sync-agents.ts`) (`4c2d008`)
- Add fixed/fluid chat width layout option with new appearance settings (`7e4d382`)

### Fixes
- Fix message list bug and update fetch URL handling (`798db5b`)

### Improvements
- Improve provider sync flow and polish settings UI (`481b458`)

### Documentation
- Add architecture documentation (`ARCHITECTURE.md`), remove unused greet command (`1ddb626`)
- Update README links and add architecture doc reference (`af820e6`, `8173d4d`)

## 1.0.0

- Initial release.
