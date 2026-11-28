# Personal Agent - Architecture

Personal Agent is a Tauri 2 desktop app (React 19 + TypeScript + Vite frontend, Rust backend) that provides a chat client for any OpenAI-compatible provider.
Conversations persist to a Turso (libsql) cloud database via HTTP, and AI streaming is proxied through Rust to avoid CORS restrictions.
The model can also call tools mid-stream (web search, URL fetch, opt-in memory) proxied through the same Rust layer, and long conversations are automatically summarized to stay within a model's context window.

## 1. High-level overview

```mermaid
flowchart LR
    subgraph Frontend["Frontend (React + TS)"]
        UI[React UI Components]
        STORE[Zustand Stores]
        LIB[Lib layer: Turso client, providers, proxy fetch]
    end

    subgraph Tauri["Tauri Shell"]
        RUST[src-tauri: Rust commands]
    end

    subgraph External["External services"]
        TURSO[(Turso / libsql database)]
        PROVIDER[AI provider APIs]
        WEB[Web pages / search engines]
    end

    UI --> STORE
    STORE --> LIB
    LIB -->|invoke proxy_stream / proxy / proxy_bytes| RUST
    LIB -->|fetch /v2/pipeline| TURSO
    RUST -->|reqwest streaming| PROVIDER
    LIB -->|AI SDK tool calls: fetchUrl, webSearch, googleSearch, duckduckgoSearch| RUST
    LIB -->|spawnSubagent: approval, then nested generateText on the same provider/model| PROVIDER
    RUST -->|reqwest / scripted webview window| WEB
```

Three distinct outbound paths exist from the frontend:

- **Persistence path**: `fetch` directly to the Turso HTTP API (`/v2/pipeline`) with a bearer token from localStorage.
  Rust is not involved in SQL at all.
- **AI path**: `invoke("proxy_stream")` -> Rust reqwest -> provider API, streaming back over a Tauri `Channel`.
  This bypasses browser CORS and lets the webview connect to arbitrary OpenAI-compatible endpoints.
- **Tool-call path**: the model itself decides to call a tool (`fetchUrl`, `webSearch`, `googleSearch`, `duckduckgoSearch`, plus opt-in `remember`/`recall`/`forget` for memory) mid-stream; each tool's `execute` runs in the frontend and either proxies an HTTP request through Rust (`proxy`/`proxy_bytes`), drives a dedicated scripted webview window for search engines that require an interactive/human-driven page load, or queries Turso directly (memory tools). One of those tools is `spawnSubagent`, which delegates a self-contained task to a nested model call on the same provider and model, but only after the user approves it in the app-wide approval dialog unless the `Auto-approve subagents` switch is on in Settings > Tool (see section 12). See sections 9-12.

## 2. Component tree

```mermaid
flowchart TD
    MAIN[main.tsx] --> APP[App.tsx: HashRouter + DataLoaders]
    APP --> DL[DataLoaders]
    DL --> MR[MigrationRunner: runMigrations if Turso configured]
    DL --> HL[HistoryLoader: loadHistory + loadProviderSyncKey]
    DL --> AL[AgentsLoader: loadFromTurso]

    APP --> LAYOUT[Layout]
    LAYOUT --> TP[ThemeProvider]
    LAYOUT --> SP[SidebarProvider]
    LAYOUT --> SIDEBAR[AppSidebar]
    LAYOUT --> INSET[SidebarInset + SidebarTrigger]
    INSET --> OUTLET[Outlet]

    SIDEBAR --> DD[DeleteConversationDialog]

    OUTLET --> CHATPAGE[ChatPage: /]
    OUTLET --> SETPAGE[SettingsPage: /settings]

    CHATPAGE --> CA[ChatArea]
    CA --> EMPTY[EmptyState: no conversation / no provider]
    CA --> CH[ChatHeader]
    CA --> ML[MessageList]
    CA --> MI[MessageInput]
    CH --> TE[TagEditor]
    ML --> MB[MessageBubble]
    MB --> MK[Markdown]
    MB --> TB[ThinkingBlock]
    MI --> COMB[Combobox: model picker]
    MI --> PIPE[Popover: attachments / slash commands]
    MI --> CUI[ContextUsageIndicator + Compact button]

    LAYOUT --> CWP[ChatWidthProvider: fixed vs full chat width]
    LAYOUT --> SAD[SubagentApprovalDialog: app-wide subagent approval gate]

    SETPAGE --> NAV[Section nav: Data, Providers, Tool, Preferences, Appearance, Instructions, Skills, Agents]
    SETPAGE --> WST[WebSearchTab: Tavily key, tool switches, auto-approve subagents]
    SETPAGE --> PREF[PreferencesTab: memory switches incl. allow forgetting, recall cap, stored memories list with per-row forget and scoped clear]
    SETPAGE --> DBREQ[DatabaseRequirement: link to Data tab when Turso is missing]
    SETPAGE --> DT[DataTab: Turso config + provider sync]
    SETPAGE --> PL[ProvidersList]
    SETPAGE --> PF[ProviderForm dialog]
    SETPAGE --> PSS[ProviderSyncSetupDialog]
    SETPAGE --> PSUM[ProviderSyncSummaryDialog]
    SETPAGE --> AT[AppearanceTab]
    SETPAGE --> AGT[AgentsSectionsGuard]
    AGT --> IT[InstructionsTab]
    AGT --> ST[SkillsTab]
    AGT --> CAT[CustomAgentsTab]
    IT --> AD[AgentDialogs: InstructionDialog / ItemDialog / DeleteConfirmDialog]
    ST --> AD
    CAT --> AD
```

## 3. Zustand store architecture

```mermaid
flowchart LR
    subgraph Stores["Zustand stores (selector-based subscription)"]
        CS[useChatStore: src/store/chat.ts]
        AS[useAgentsStore: src/store/agents.ts]
    end

    subgraph ChatState["useChatStore state"]
        C1[conversations, selectedConversationId]
        C2[providers, selectedModel, disabledModels]
        C3[thinkingLevel]
        C4[history: isHistoryLoaded, isHistoryLoading, historyError]
        C5[sidebar groups: today, yesterday, previous7Days, monthGroups]
        C6[provider sync: key, status, summary, pending]
        C7[per-conversation summary + summarizedUpToId for context compaction]
        C8[transient: conversationActivity per in-flight turn, in memory only]
        C9[transient: messageToolActivity tool counts per assistant message, in memory only]
        C10[transient: compactingConversations manual compaction window, in memory only]
        C11[transient: conversationQueues waiting messages per conversation, in memory only]
        C12[transient usage: lastTurnUsage, sessionTokenUsage, in memory only]
    end

    subgraph AgentsState["useAgentsStore state"]
        A1[userInstructions, activeInstructionId]
        A2[skills, activeSkillId]
        A3[customAgents, activeAgentId]
    end

    CS --- C1
    CS --- C2
    CS --- C3
    CS --- C4
    CS --- C5
    CS --- C6
    CS --- C7
    CS --- C8
    CS --- C9
    CS --- C10
    CS --- C11
    CS --- C12
    AS --- A1
    AS --- A2
    AS --- A3
```

Key selectors and consumers:

- `selectSelectedConversation(state)` (store/chat.ts) drives `ChatArea` and `useChat`.
- Selecting a sidebar row seeds its conversation from the row's real summary when the conversation row is not in the store yet (`selectConversationFromSummary`; search hits render straight from summaries and can name a conversation that no date group has seeded), so no conversation is ever created with a placeholder title.
- `getSelectedModelInfo(state)` resolves the active model for message metadata.
- `MessageBubble` subscribes to its own `messageToolActivity[message.id]` entry only, so a streaming turn that calls tools never re-renders the other messages; `MessageList` must not select the whole map.
- Store actions wrap persistence: chat actions call `turso-repository`, agents actions call `agent-repository`, provider actions call `providerStorage` + `providerSync`.
- `forkConversation(sourceId, upToMessageId?)` copies a conversation through the pure builder in `store/chat-fork.ts`, inserts the copy at the head of `conversations` and `today`, marks it loaded, selects it, and persists it with `saveConversation` (conversation row plus every copied message row in one batched call). It is `null`-returning and never mutates the source conversation.
- `useChat` (hooks/use-chat.ts) is the only orchestrator that crosses both stores to compose the system prompt.
- `conversationQueues` in the same transient slice holds each conversation's waiting messages (`QueuedMessage`), keyed by conversation id and never persisted: a key exists only while that conversation has waiting items, the queue is capped at `MAX_QUEUED_MESSAGES` per conversation, and `selectConversationQueue` returns one shared empty array so a per-conversation selector keeps a stable snapshot. `deleteConversation` clears the queue with the conversation, the month-growth prune in `loadMoreMonthConversations` drops the queues of the rows it removes, and a reload starts empty because nothing was written.
- `lastTurnUsage` and `sessionTokenUsage` in the same transient slice hold token usage: one latest-turn record per conversation (carrying its assistant message id, so the meter shows a record only for the message it belongs to) plus one app-session aggregate across every conversation. Both are memory only, survive conversation switching, and return to zero on reload. `recordTurnUsage` adds every finished turn to the session total but writes a per-conversation record only while that conversation still exists, so a turn that finishes after a delete counts its spend without resurrecting a record; `resetSessionTokenUsage` clears only the session rows; and `deleteConversation` drops the deleted conversation's latest-turn record without reducing the spend.
- Subagent approvals are deliberately not store state: pending requests, their resolvers, and their subscribers live in the module-level queue in `lib/subagent-approval.ts`, which `hooks/use-subagent-approval.ts` adapts to React through `useSyncExternalStore`. There is no subagent store, and no pending request or decision is persisted; the only durable part is the user's `Auto-approve subagents` preference in Settings > Tool.
- `useForkConversation` (hooks/use-fork-conversation.ts) is the only orchestrator for forking: it owns the busy guard (turn in flight, manual compaction window, streaming message, or messages still loading), the lazy message load with two distinct post-await error outcomes (a load-failure toast, and a separate "no longer exists" toast when the source row is gone), the store call, the toasts, and the navigation to `/`.

## 4. Chat send flow (frontend -> Rust proxy -> AI provider)

```mermaid
sequenceDiagram
    participant UI as MessageInput
    participant HOOK as useChat (hooks/use-chat.ts)
    participant STORE as useChatStore
    participant AGENTS as useAgentsStore
    participant SDK as AI SDK streamText
    participant AIPROXY as lib/ai.ts proxyFetch
    participant RUST as Rust proxy_stream (proxy.rs)
    participant PROVIDER as AI provider API
    participant TURSO as Turso HTTP API

    UI->>HOOK: sendMessage(content, attachments)
    HOOK->>AGENTS: read active instruction / skill / agent content
    HOOK->>STORE: addMessage(user message)
    HOOK->>SDK: streamText with createChatModel (lib/chat-model.ts)
    SDK->>AIPROXY: fetch(url, init) via proxyFetch
    AIPROXY->>RUST: invoke("proxy_stream", { request, channel })
    RUST->>PROVIDER: reqwest streaming request
    PROVIDER-->>RUST: SSE / chunked response
    RUST-->>AIPROXY: channel.onmessage chunks
    AIPROXY-->>SDK: ReadableStream<Uint8Array> response
    SDK-->>HOOK: fullStream text + reasoning deltas
    HOOK->>STORE: appendMessageContent / appendMessageReasoning
    HOOK->>STORE: persistConversation(conversationId)
    STORE->>TURSO: saveConversation -> tursoExecuteMany -> fetch /v2/pipeline
    HOOK->>STORE: setConversationTitle (generated via generateConversationTitle)
    HOOK->>HOOK: streamAssistantTurn reports TurnOutcome (success / stopped / error / blocked)
    HOOK->>STORE: on success, drainConversationQueue(conversationId) removes the queue head
    HOOK->>HOOK: queued item runs the same send path, one turn at a time
```

Details:

- When `connectionMode` is `proxy`, the AI SDK gets `fetch: proxyFetch`; otherwise the webview fetches directly. The choice is made by `shouldUseProxy` (lib/providers.ts) and applied inside `createChatModel` (`lib/chat-model.ts`); `hooks/use-chat.ts` keeps `shouldUseProxy` only to shape the error toast.
- A stream counts as complete only when the provider sent a finish reason. A clean close without one (an upstream gateway or network layer cutting the SSE body during a long thinking phase) is retried up to 2 times; if every attempt is interrupted, the longest partial output is restored so the turn ends with a visible error instead of a silently truncated answer. A finish reason of `length` reports an output-limit error rather than a complete answer, and a completed stream that produced no text at all reports an empty-response error instead of ending in a silent, empty bubble.
- `proxyFetch` (lib/ai.ts) converts a standard `fetch` signature into a Tauri channel stream, and maps `AbortSignal` to `invoke("abort_stream")`.
- Streaming chunks are appended to the message in the store, so the UI updates per token.
- Turn activity and abort ownership live outside component instances: `conversationActivity` (`store/chat-transient.ts`) holds one entry per conversation with a turn in flight, `compactingConversations` in the same slice holds the ids of conversations with a manual compaction running, and the `AbortController` registry lives in `hooks/chat-stream-lifecycle.ts`. `useChat` registers the turn before the first request (so the sidebar spinner covers auto-compaction too), updates its phase (`thinking` / `streaming` / `tool`) from stream parts, and clears it in a single `finally` that also cancels any pending subagent approval of that conversation (section 12); `compactNow` marks and clears the compaction window in the same slice, which is how the composer disable state and the fork busy guard see a compaction that has no turn and no streaming message. `deleteConversation` also clears the activity, compaction, and tool-activity entries of a deleted conversation, so a row cannot leave an orphaned spinner or a permanently blocked fork behind. Switching conversations therefore neither hides a running turn nor breaks its stop button. None of this state is persisted.
- Before the request is sent, `buildOutgoingContext` (lib/context.ts) collapses history into `[persisted summary] + [raw tail]` when a summary exists and its cutoff message is still present; otherwise it sends full history. If estimated tokens exceed 70% of the resolved context window and no valid summary covers the history, auto-compaction runs first (see section 9) before the real request goes out.
- Non-Gemini providers get `tools: { fetchUrl, webSearch?, googleSearch?, duckduckgoSearch?, createPdf?, remember?, recall?, forget?, spawnSubagent }` (built by `buildEnabledTools` in `lib/tools/registry.ts`; research, search, PDF, and memory tools are gated on stored API keys/toggles while `spawnSubagent` is registered for every non-Gemini provider regardless; memory tools additionally require the master memory switch plus a configured Turso database and receive the current `conversationId` for short-term scoping, while `forget` is registered inside the same gate and refuses to delete unless the `Allow agent to forget memories` switch in Settings > Preferences is on, read once when the turn starts; `fetchUrl`/`webSearch` come from the shared read-only `buildResearchTools` set that subagents also use) with `stopWhen: continueUntilAnswered`, an always-false stop condition that lets the model chain tool calls for as long as the work needs, so a research turn is never cut off by a step budget; the turn ends when the model answers without calling a tool, and the user owns stopping through Stop. A completed stream with no text reports an empty-response error instead of an empty bubble. Those tools are built by `lib/tools/registry.ts`, not by `useChat`, so the tool set can grow without growing the hook.
- When memory is enabled, a short tool-use instruction is appended to the system prompt (never any stored memory rows); the prompt is rebuilt from live store state at every send/regenerate/edit so Preferences changes apply to the next request without a reload.
- Conversation and messages are persisted after stream completion (or retry after transient errors with up to 2 retries).
- Token usage is captured once per turn, and nothing is recorded before the assistant message exists, so the compaction early returns record nothing. The `finish` part's `totalUsage` (already accumulated by the SDK across every tool-call step, so per-step usage is never summed again) is kept per attempt and reset at the top of each retry attempt; the attempt that actually ends the turn hands it to `createTurnUsageRecorder` (`hooks/chat-usage.ts`) at every terminal path (success, stop, `AbortError`, a stop while waiting to retry - which nulls `lastError`, so the final error block does not run - and the error block after partial-output restore). The recorder writes to the store at most once, prefers the provider's numbers, and falls back to the `lib/usage.ts` characters/4 estimate - labeled estimated - for a stopped, failed, or usage-less turn, with input from the outgoing request and output from the visible content and reasoning only. Title generation, compaction summaries, and subagent runs are separate model calls and are not counted, retried attempts are undercounted by design, and none of these numbers is persisted.
- Attachments are flattened into the user message before sending (`buildUserContent`): images become data-URL image parts, PDFs are text-extracted through Rust (`extract_pdf_text`) and sent as text, and every other supported text file is read as text - so non-image attachments travel as plain text parts rather than binary.
- Editing or regenerating a message inside the already-summarized region invalidates the persisted summary (`isSummaryInvalidatedBy`, store/chat-helpers.ts) so a stale summary is never sent alongside changed history.
- The send path is conversation-scoped. `sendMessageToConversation(conversationId, content, attachments)` addresses one explicit conversation and never reads the selection, so a queue flush can send into a conversation the user has switched away from; `sendMessage` reads the selected id once, at call time, and delegates. Nothing about consent travels with a message: `streamAssistantTurn` reads the `Auto-approve subagents` and `Allow agent to forget memories` switches from Settings once per turn, so every turn starter uses the current value. The send path (`streamAssistantTurn` and `streamAssistantResponse`) decides how a turn ended and reports it as a `TurnOutcome` (`success` / `stopped` / `error` / `blocked`); the queue never infers the result from `conversationActivity`. On `success`, the async body that started the turn awaits `drainConversationQueue` (`hooks/chat-turn-runner.ts`), which removes the head of that conversation's queue, sends it, and repeats until the queue is empty or a turn does not succeed. Regenerate and edit also drain on success, while stop, abort, and provider errors leave the remaining items in place for an explicit Resume; a blocked send puts the item back at the head, but only while the conversation still exists; the drain reports that stop to its caller instead of showing a toast itself, so only an explicit Resume explains the pause. Every flush resolves the provider, model, thinking level, and system prompt at send time, so a model switched mid-turn applies to the queued turn that follows, and slash commands are parsed exactly once when their own turn starts. The queue itself lives in the transient `conversationQueues` slice, so it is memory only and never reaches Turso or localStorage.

## 5. Persistence flow (frontend -> Turso)

```mermaid
flowchart LR
    subgraph Repos["Repository layer"]
        TR[turso-repository.ts: conversations + messages]
        AR[agent-repository.ts: instructions, skills, agents]
    end

    subgraph Wire["Wire layer (lib/turso.ts)"]
        TS[tursoSelect]
        TE[tursoExecute]
        TEM[tursoExecuteMany]
    end

    subgraph Storage["Local config (localStorage)"]
        CFG[config.ts: turso url/token, selected model, disabled models]
        PS[providerStorage.ts: provider records with encrypted keys]
    end

    UI2[Store actions] --> Repos
    UI2 --> PS
    Repos -->|if Turso configured| Wire
    Wire -->|fetch POST /v2/pipeline, Bearer token| TURSO2[(Turso)]
    PS -->|AES-GCM via WebCrypto| ENC[providerEncryption.ts]
    ENC --> SYNC[providerSync.ts: push / pull / merge]
    SYNC --> TURSO2
```

Data mapping:

- `turso.ts` serializes JS values to wire types (`text` / `integer` / `real` / `null`) and maps rows back with `parseValue`.
- Provider deletion is tombstoned: `providerStorage` keeps a `deleted-provider-ids` list in localStorage, and `providerSync.mergeAndApply` skips any id in that list (deleting a stale remote copy if one resurfaces) so a provider the user deleted is never resurrected by a later sync. Tombstones are dropped once the provider is gone from both sides.
- `runMigrations()` (turso-repository.ts) versions the schema through the `schema_meta` table (currently version 8; v7 dropped the transient `messages.reasoning` column, v8 added the `memories` table with dedup/retrieval indexes for opt-in agent memory).
- Tables: `conversations` (incl. `summary`, `summarized_up_to_id`), `messages`, `memories`, `user_instructions`, `skills`, `custom_agents`, `provider_configs`, `schema_meta`.
- A fork is persisted as a brand-new conversation row plus new message rows: there is no lineage column, no schema change, and the title prefix `Forked from ...` is the only origin marker. Tags are copied, while pin state, transient turn state (`conversationActivity`, `messageToolActivity`), message `status`/`error`, and streaming state are not. A trailing assistant message that carries only an error is dropped, and nothing is forked when that empties the copy. The compaction summary is carried only when the copied range covers its cutoff message, and `summarizedUpToId` is remapped to the fork's own message id.
- Conversation export is read-only: the formatted Markdown goes through the existing save dialog plus `invoke("write_file")` path in `lib/download.ts`, adds no Rust command, and writes nothing to Turso or localStorage. Message rows carry no `reasoning` and no attachment contents (v7 dropped the column), so an export taken after a reload omits the thinking section and the attachment line, while the persisted error text and edited stamps still appear - exactly what the UI can show.
- SQL is written by hand with `?` placeholders; there is no ORM.
- All CRUD is guarded by `getTursoConfig()` - without a Turso URL/token in localStorage, persistence is a no-op and the app runs in memory only.
- The `memories` table holds both memory types (`short_term` scoped to one conversation via `conversation_id`/`scope_key`, `long_term` global with `NULL` conversation id). SQLite foreign keys are not enforced on the Turso request path, so `deleteConversation()` explicitly deletes scoped memories before messages and the conversation row.

## 6. Rust backend (src-tauri)

```mermaid
flowchart LR
    subgraph Rust["src-tauri/src"]
        LIB[lib.rs: run + invoke_handler + native menu]
        PROXY[proxy.rs: proxy, proxy_stream, abort_stream, proxy_bytes]
        STATE[StreamState: abort-id -> oneshot sender]
        GS[google_search.rs]
        DDG[duckduckgo_search.rs]
        SW[search_window.rs: shared webview-window helpers]
        PDF[pdf_text.rs: extract_pdf_text]
    end

    subgraph Plugins["Tauri plugins"]
        P1[tauri-plugin-opener]
        P2[tauri-plugin-dialog]
    end

    LIB --> PROXY
    LIB --> STATE
    LIB --> GS
    LIB --> DDG
    LIB --> P1
    LIB --> P2
    GS --> SW
    DDG --> SW
    PDF -->|pdf-inspector crate| PDFTXT[PDF file -> extracted markdown]
    PROXY -->|Channel<StreamChunk>| FRONT[Frontend Channel API]
    SW -->|scripted WebviewWindow + eval polling| ENGINE[Google / DuckDuckGo results page]
```

Registered commands (lib.rs):

| Command | Purpose |
| --- | --- |
| `proxy` | One-shot HTTP proxy (JSON in / JSON out) |
| `proxy_stream` | Streaming proxy over `tauri::ipc::Channel` for AI SSE |
| `abort_stream` | Cancels an in-flight stream by `abort_id` |
| `proxy_bytes` | Binary proxy returning base64 (used for file downloads) |
| `google_search` / `collect_google_results` | Opens a scripted Google results webview and scrapes results |
| `duckduckgo_search` / `collect_duckduckgo_results` | Same pattern against DuckDuckGo |
| `extract_pdf_text` | Extracts markdown from a PDF attachment's bytes (via the `pdf-inspector` crate, capped at 20 MB, wrapped in `catch_unwind` for malformed files) |
| `write_file` | Writes bytes to a path chosen via the save dialog |

Rust holds no application state beyond `StreamState` (a map of abort IDs to oneshot senders); all business logic lives in the frontend. `google_search`/`duckduckgo_search` are the exception: `search_window.rs` opens a real, visible `WebviewWindow` pointed at the engine's results page, injects a "Done" button via `initialization_script`, and polls (`eval_with_callback`, 500ms interval, 2 minute timeout) until the user clicks it and `window.__paResults` is populated - this is a human-in-the-loop scrape, not a headless request, because these engines block scripted/headless traffic.

lib.rs also builds a native application menu in `.setup()` via `build_menu` (App / File / Edit / View / Window / Help submenus). The Help submenu adds "GitHub Repository" and "Report an Issue" items handled by `on_menu_event`, which opens the matching URL through `tauri-plugin-opener`. This native menu replaces the default OS-generated menu so platform-specific items (About, Hide, Quit on macOS) behave consistently.

## 7. Module and path conventions

Path aliases (tsconfig.json): `#components/*`, `#lib/*`, `#hooks/*`, `#store/*`.

```mermaid
flowchart TD
    SRC[src] --> PAGES[pages: chat.tsx, settings.tsx]
    SRC --> COMP[components]
    SRC --> STORE[store: chat.ts, chat-transient.ts, chat-fork.ts, agents.ts, chat-helpers.ts]
    SRC --> HOOKS[hooks: use-chat.ts, use-composer-submit.ts, use-fork-conversation.ts, use-export-conversation.ts, use-subagent-approval.ts, chat-stream-lifecycle.ts, chat-turn-runner.ts, chat-usage.ts, use-mobile.ts]
    SRC --> LIB[lib]
    COMP --> CHAT[chat: chat-area, header, list, bubble, input, queued-messages, session-usage-meter, tag-editor, markdown, thinking-block, tool-activity, subagent-approval-dialog, empty-state]
    COMP --> SET[settings: data-tab, providers-list, provider-form, provider-sync dialogs, web-search-tab, preferences-tab, memory-list, memory-list-row, database-requirement, agents-tab, agent-dialogs, appearance-tab]
    COMP --> UI[ui: shadcn-style primitives]
    LIB --> TOOLS[tools: registry, research, subagent, web-search, google-search, duckduckgo-search, fetch-url, remember, recall, forget, create-pdf, search-window, proxy-request]
    LIB --> MEM[memory-repository.ts + memory-repository.types.ts: dedup, scoped LIKE search, list, delete by id, scoped clear; memory-recall-format.ts: labels, ids, cap-aware truncation]
    LIB --> MODEL[chat-model.ts: the single provider -> AI SDK model factory + reasoning mapping]
    LIB --> USAGE[usage.ts: token formatting + turn/session usage arithmetic]
    LIB --> EXPORT[export-conversation.ts: pure Markdown document formatter]
    LIB --> FILE[filename.ts: Tauri-free filename sanitizer, re-exported by download.ts]
    LIB --> SUB[subagent.ts: one nested run; subagent-approval.ts: in-memory approval queue]
    LIB --> IDS[ids.ts: conversation and message id factories]
    LIB --> TYPES[types/chat.ts: Message, Conversation, UserInstruction, Skill, CustomAgent; types/memory.ts: MemoryType, MemoryRecord, StoredMemory, RecalledMemory, RecallResult]
```

Responsibilities by layer:

- **pages** - route-level shells, no business logic.
- **components/chat** - pure presentational chat UI; reads stores via selectors; uses `useChat` for actions. `queued-messages.tsx` is purely presentational: it renders the waiting items of the visible conversation with their remove, Resume, and Clear all controls and owns no queue state. `session-usage-meter.tsx` is the header's usage entry point: it renders the session total and a popover with the latest turn of the selected conversation plus the session rows, subscribing only to references that change when a turn is recorded or the session total is reset.
- **components/settings** - settings UI with local component state; calls store actions.
- **components/ui** - reusable shadcn/ui primitives (button, dialog, sidebar, combobox, etc.).
- **components/chat-width-provider** - React context for the fixed-vs-full chat column width toggle, persisted via `lib/config.ts`.
- **store** - zustand stores that own state + orchestrate persistence; `chat-transient.ts` is the exception on the persistence side, holding the in-memory-only turn activity, manual compaction window, tool activity, per-conversation send queue, latest-turn token usage per conversation, and the app-session token totals.
- **store/chat-fork** - pure conversation copy semantics: cut point, new ids, sequential timestamps, title rules, and the summary remap. It imports no store and no repository, which keeps the oversized `store/chat.ts` down to one thin action and keeps the copy rules in one place.
- **hooks/use-chat** - chat orchestration (streaming, retries, title generation, offline handling, context compaction, explicit conversation-scoped sends, and the queue actions).
- **hooks/use-composer-submit** - the composer's submit decision and keyboard branching: one validated submission either sends immediately or becomes a queued item while a turn is running, and Enter with the slash list open selects the highlighted entry instead of submitting. It holds no state; the composer keeps its text and attachments. An immediate send is cleared optimistically and puts the text and attachments back when the send reports `blocked`, so nothing is discarded silently. Consent is not part of a submission: the subagent and forgetting switches live in Settings and are read when a turn starts.
- **hooks/use-fork-conversation** - fork orchestration only: the busy guard, the lazy message load (whose post-await path distinguishes a load failure from a source that no longer exists), the store call, the toasts, and the redirect to `/`. Both fork entry points (header button, per-message action) share it.
- **hooks/use-export-conversation** - export orchestration only: the busy guard, the empty guard, the lazy message load (re-reading `loadedConversationIds` afterwards, because the store swallows load errors), the two pure calls, the save dialog, and the toasts. It shares `lib/conversation-busy.ts` with the fork hook, so both header actions agree about busy state, and it resolves the clicked conversation by id after the await so switching or deleting a conversation cannot mix two transcripts.
- **hooks/use-subagent-approval** - a `useSyncExternalStore` adapter over the approval queue in `lib/subagent-approval.ts`. It copies no state into a store; the queue is a module-level in-memory registry because the requesting side (`tool.execute`) is plain TypeScript.
- **hooks/chat-stream-lifecycle** - the turn lifecycle writer while a turn is in flight: per-conversation `AbortController` registry plus start / phase / finish / abort functions that keep activity honest across conversation switches, and `hasActiveConversationTurn` for the queue drain's "is a turn already running" check. `store/chat.ts` clears the entry of a deleted conversation separately, as an orphan guard.
- **hooks/chat-turn-runner** - the sequential turn runner and queue drain. It holds no queue data, only the module-level `Set` that prevents two concurrent drains of one conversation, and it is plain TypeScript with no React imports: given a conversation id and a way to send one message, it runs turns back to back until the queue empties or a turn does not succeed, re-reading the head every iteration and stopping on anything except a `success` outcome. It shows no toast: it reports whether it stopped because of a `blocked` send, and the caller decides what the user is told.
- **hooks/chat-usage** - the usage capture policy of one assistant turn: one write per turn, provider usage first, the `lib/usage.ts` estimate as fallback (reading the assistant message for the output estimate), and a development-only log of the exact numbers. `use-chat.ts` only wires the `finish` part and calls the recorder from each terminal path.
- **lib** - stateless infrastructure: Turso wire client, repositories, provider storage/encryption/sync, Tauri proxy fetch, config keys, download helpers, AI SDK glue, context/token estimation (`context.ts`), the shared busy predicate for conversation actions (`conversation-busy.ts`), and the conversation/message id factories (`ids.ts`).
- **lib/export-conversation** - the conversation document format and nothing else: `formatConversationMarkdown` builds the title heading, metadata list, and per-message blocks (assistant metadata, collapsible thinking, attachment names, verbatim content, edited stamp, error blockquote), and `buildExportFilename` builds a sanitized, date-stamped base name. No store, no Tauri, no toast, so the output is inspectable in isolation.
- **lib/filename** - `sanitizeFilename` only, with no Tauri import: it lives outside `download.ts` (which imports the dialog and core APIs) so a pure module such as the exporter can shape a file name without pulling Tauri into its import graph. `download.ts` imports it from here and re-exports it, so existing callers keep importing it from the download module.
- **lib/chat-model** - the one place that turns a stored provider into an AI SDK model (`createChatModel`) plus the thinking-level to reasoning-effort mapping (`resolveReasoningEffort`). `use-chat.ts`, `title.ts`, and `subagent.ts` all use it, so proxy routing and Opencode Go session headers cannot drift between the parent stream, titles, summaries, and nested runs.
- **lib/usage** - pure token usage arithmetic and formatting with no store or React import: `formatTokenCount` (shared by the composer indicator, the header badge, and the popover), the provider-to-turn and estimate-to-turn conversions, and the session-total accumulation. Costs are out of scope because `ModelInfo` carries no pricing data.
- **lib/subagent** - one nested run (stateless): prompt composition, per-step token budget stop condition, timeout, parent-abort forwarding, report truncation, and the subagent policy constants.
- **lib/subagent-approval** - consent and nothing else: a module-level FIFO queue of pending spawn requests, the promise resolvers, the subscribers, and the abort/conversation-delete cancellation paths. It holds no persistence and knows nothing about models or tools.
- **lib/tools** - AI SDK `tool()` definitions the model can call mid-stream, each individually toggled on in Settings > Tool: `fetchUrl` (proxied GET + HTML-to-text), `webSearch` (Tavily API, also needs a saved API key), `googleSearch`/`duckduckgoSearch` (drive the Rust scripted-webview scrape via `search-window.ts`), `proxy-request` (shared `invoke("proxy")` wrapper). Memory tools `remember`/`recall`/`forget` (Settings > Preferences master switch + Turso required) read from, write to, and delete from the `memories` table via `memory-repository.ts`; `forget` additionally refuses unless `Allow agent to forget memories` is on in Settings > Preferences, read at turn start. See section 11.
- **lib/memory-repository** - SQL only: deterministic create/dedup, scoped `LIKE` search, the newest-first list behind Settings, delete-one by primary key, clear by explicit type or clear-all, and row mapping. Its Turso wire row shapes live next door in `memory-repository.types.ts`, so no named type declaration sits in the implementation file.
- **lib/memory-recall-format** - the bounded recall result and nothing else: type labels, the per-row id, separators, truncation, and `estimatedTokens`, with no store, Turso, or React import.
- **lib/types/memory.ts** - shared `MemoryType` (`short_term` | `long_term`), `MemoryRecord`, `StoredMemory` (a stored row plus its short-term conversation title), the id-bearing `RecalledMemory`, and the bounded `RecallResult` returned to the model.

## 8. Startup sequence

```mermaid
sequenceDiagram
    participant MAIN as main.tsx
    participant APP as App.tsx
    participant MR as MigrationRunner
    participant TR as turso-repository
    participant HL as HistoryLoader
    participant CS as useChatStore
    participant AL as AgentsLoader
    participant AS as useAgentsStore
    participant TURSO as Turso

    MAIN->>APP: render
    APP->>MR: check getTursoConfig()
    alt Turso configured
        MR->>TR: runMigrations()
        TR->>TURSO: CREATE TABLE IF NOT EXISTS ... + version bumps
    end
    APP->>HL: mount
    HL->>CS: loadHistory()
    CS->>TURSO: loadConversationSummaries (grouped by date)
    CS->>CS: loadProviderSyncKey() from localStorage
    APP->>AL: mount
    AL->>AS: loadFromTurso()
    AS->>TURSO: load user_instructions, skills, custom_agents
    APP->>ROUTES: render ChatPage or SettingsPage
```

## 9. Context compaction

Plans: `plans/context-compaction.md`, `plans/sidebar-optimization.md`. Tickets 21-26.

```mermaid
flowchart TD
    EST[estimateTokens: chars/4 heuristic + flat per-image cost, non-image attachments counted by text length, memoized per message id] --> CHECK{shouldCompact: tokens > 70% of resolveContextWindow}
    RESOLVE[resolveContextWindow: model's real contextWindow if known, else PROVIDER_WINDOW_RULES static table, else 256k default] --> CHECK
    CHECK -->|yes, and no valid summary| RUN[runCompaction: generateConversationSummary over history minus a raw tail]
    RUN --> PERSIST[setConversationSummary: summary + summarizedUpToId, written to conversations.summary/summarized_up_to_id]
    PERSIST --> OUT[buildOutgoingContext: send summary + raw tail instead of full history]
    CHECK -->|no| OUT
    EDIT[Edit / regenerate a message inside the summarized prefix] --> INVALIDATE[isSummaryInvalidatedBy clears summary + summarizedUpToId]
    INVALIDATE --> CHECK
```

- Auto-compaction runs inline in `use-chat.ts` right before a request would exceed the threshold; a manual "Compact" button (`compactNow`) in `MessageInput` triggers the same `runCompaction` path on demand. The two paths differ in their abort wiring: manual compaction runs under a dedicated signal that nothing aborts today, while auto-compaction shares the turn's signal and is abortable through Stop. The manual window is mirrored into the transient `compactingConversations` set, so sending and forking stay blocked for the whole compaction call rather than only for the turn.
- A fixed-size raw tail (`compactionTailSize`) is always kept unsummarized so the most recent turns stay verbatim in context even immediately after compaction.
- If compaction itself fails (e.g. provider error), the send proceeds with full history rather than blocking the message.
- `ContextUsageIndicator` (message-input.tsx) surfaces context usage live in the UI so the user sees it before it triggers compaction. When the selected conversation has a provider-reported usage record from its last completed turn that still matches a present message, the indicator shows that record's total tokens (input + output, which already include system prompt, tool schemas, and history) plus an estimate of the messages recorded after that turn and the unsent draft, matching the context indicators of CLI agents such as Pi; when no usable record exists it falls back to `estimateTokens` over the outgoing context plus the draft, and `resolveContextWindow` supplies the window in both cases.

## 10. Agentic tool calling (web search / fetch / delegation)

```mermaid
flowchart LR
    HOOK2[useChat: buildEnabledTools] -->|gated on stored keys/toggles| RTOOLS[buildResearchTools: fetchUrl / webSearch]
    HOOK2 -->|parent only| TOOLS2[googleSearch / duckduckgoSearch / createPdf / remember / recall / forget]
    HOOK2 -->|non-Gemini only| SPAWN[spawnSubagent]
    RTOOLS -->|fetchUrl, webSearch| PR[proxy-request.ts: invoke proxy] --> RUSTP[proxy.rs]
    TOOLS2 -->|googleSearch, duckduckgoSearch| SWTS[search-window.ts: invoke google_search / duckduckgo_search]
    SWTS --> RUSTSW[search_window.rs: open scripted WebviewWindow, poll for user click]
    RUSTP --> EXT1[Tavily API / arbitrary fetched URL]
    RUSTSW --> EXT2[Google / DuckDuckGo results page, visible to the user]
```

- Tools are disabled entirely for Gemini-family providers (`isGeminiProvider` in `lib/providers.ts`) due to a known 400 with tool schemas; otherwise `buildEnabledTools` (`lib/tools/registry.ts`) assembles whichever tools are individually toggled on in `WebSearchTab` settings - `fetchUrl` and `googleSearch`/`duckduckgoSearch` are plain on/off switches, `webSearch` additionally requires a saved Tavily API key. `spawnSubagent` is the exception: it is registered for every non-Gemini provider regardless of those toggles, and only the read-only research tools it inherits follow them, which is why its description is derived from the research set actually built.
- `streamText` is called with `stopWhen: continueUntilAnswered`, an always-false stop condition. The SDK's default is one step, and a single-step tool turn would end on an unspent tool call, so the condition is what keeps the tool loop running; returning `false` means no step budget at all. The model can chain as many tool calls (e.g. search then fetchUrl) as it needs within one send, the loop ends only when the model produces a step without tool calls, and the only cap is the user's Stop button. This matches interactive CLI agents, which never abandon a task at an arbitrary step count. `StreamEmptyResponseError` covers the remaining case where a completed stream carried no text at all and is not retried automatically, so a silent, empty bubble cannot happen.
- Each assistant turn surfaces its tool-call count live from `fullStream`: `useChat` maps `tool-call` / `tool-result` / `tool-error` parts to the transient `messageToolActivity` slice, and `ToolActivity` (`components/chat/tool-activity.tsx`) renders the count plus an expandable per-call list inside that message's bubble. Counts aggregate every step of the run, are keyed by assistant message id, restarted by a retry, cleared on message/conversation removal, and stay session-only: nothing is persisted and reloading the app drops them. A call whose turn ends before its settlement part arrives (user stop, terminal stream error, exhausted retries) is finalized as `interrupted` rather than left running, so no spinner outlives its turn.
- `googleSearch`/`duckduckgoSearch` are deliberately human-in-the-loop: they open a real, visible Tauri window on the actual results page (not a headless scrape) because both engines block scripted traffic; the model waits on `poll_for_results` until the user reviews results and clicks "Done".
- Subagent delegation and memory deletion are the model-initiated tools that need the user's consent before they run: `spawnSubagent` registers only for non-Gemini providers and opens the app-wide approval dialog unless `Auto-approve subagents` is on in Settings > Tool, and `forget` refuses unless `Allow agent to forget memories` is on in Settings > Preferences. Both are persistent opt-ins read once at the start of every assistant turn, so send, queued drain, regenerate, edit, and retry all use the current setting. See sections 11 and 12.

## 11. Agent memory (remember / recall / forget)

Plans: `plans/memory.md`, `plans/08.forget-a-memory.md`.

```mermaid
flowchart LR
    PREF2[PreferencesTab: master + short/long-term switches, token cap, stored memories section] --> CFG2[config.ts: localStorage flags, validated 1-2000 cap]
    PREF2 --> MLIST[memory-list.tsx: newest 200, per-row forget, scoped clear]
    HOOK3[useChat: buildEnabledTools + memory system instruction] --> REM[remember tool]
    HOOK3 --> REC[recall tool]
    HOOK3 --> FORGET[forget tool: one id, consent-gated]
    REM --> MEMREPO[memory-repository.ts: dedup, scoped LIKE search, list, delete by id, scoped clear]
    REC --> FMT[memory-recall-format.ts: type labels, ids, cap-aware truncation]
    FMT --> MEMREPO
    FORGET --> MEMREPO
    MLIST --> MEMREPO
    MEMREPO --> TURSO3[(Turso memories table)]
```

- Memory is off by default and model-controlled: stored rows are never injected into the prompt automatically. When enabled, the model gets `remember`/`recall`/`forget` tool definitions plus a short usage instruction; it calls `recall` only when prior context seems relevant.
- Both types share one `memories` table discriminated by `memory_type`. `short_term` rows are scoped to the current `conversationId` (passed by the application, never chosen by the model) and deleted explicitly with their conversation; `long_term` rows are global (`NULL` conversation id, `global` scope key).
- Writes deduplicate deterministically on `(memory_type, scope_key, normalized_content)` (trimmed + case-folded) via `INSERT OR IGNORE`, so stream retries cannot create duplicates. Queries escape `%`, `_`, and `\` and use an explicit `ESCAPE` clause.
- `recall` results are bounded by the configured token cap (default 500, range 1-2000), counting the type label, the memory id, the content, and separators via `estimateTextTokens`; oversized rows are truncated or omitted and the result carries a `truncated` flag. Every emitted memory carries its `id` in the JSON tool result, so the model can name exactly one row later, and the id is part of the counted text, which is why the same cap now fits slightly fewer rows. `memory-recall-format.ts` owns the labels, ids, separators, truncation, and `estimatedTokens` in one pure module with no store, Turso, or React import, so cap enforcement and label overhead still live together.
- Settings > Preferences lists the newest `MEMORY_LIST_LIMIT` (200) stored rows, newest first, with the type as text, the full content, the stored date, and - for short-term rows - the conversation title resolved through a left join. The list loads and allows deletion even while memory is disabled, because disabling keeps the rows.
- Deletion is always explicit and named: `deleteMemory` deletes one row by primary key and returns what it removed, `clearMemories(memoryType)` deletes one explicit type, and `clearMemories()` is the only unpredicated delete, reachable only through the confirmed "Clear all" action. `deleteConversation` removes the short-term rows of that conversation. No delete path matches on content or uses `LIKE`, and every value is parameterized.
- `forget` deletes exactly one memory by id, takes that id from `recall` (which already scopes short-term rows to the current conversation) or from `remember`, and refuses unless `Allow agent to forget memories` is on in Settings > Preferences. That switch is a persistent opt-in in localStorage, read once when each assistant turn starts - so regenerate, edit, retry, and queued drains all see the current value - and threaded through `buildEnabledTools` into the tool. The tool reports the removed content and returns `{ error }` for an unknown, empty, over-long, or fabricated id; it deletes at most one row per call and points to Preferences for removing everything. Its description is built from that switch, so an opted-in turn never reads a request for approval, and a refusing turn points the user at the switch.
- Memory failures are bounded `{ error }` / empty-result tool results that never abort the assistant response. Disabling memory stops new reads and writes but keeps existing rows for re-enabling; clearing requires confirmation in Preferences. The per-type switches gate `remember` and `recall`, not deletion by id: an id the model already holds can still be forgotten after a type is turned off.
- There are no embeddings, vector search, or automatic per-turn extraction - retrieval is an explicit, bounded tool lookup.

## 12. Subagents (spawnSubagent)

Plan: `plans/04.subagent-tool.md`.

```mermaid
sequenceDiagram
    participant PARENT as parent streamText
    participant TOOL as spawnSubagent (tools/subagent.ts)
    participant QUEUE as subagent-approval.ts
    participant DIALOG as SubagentApprovalDialog (Layout)
    participant NESTED as nested generateText (lib/subagent.ts)

    PARENT->>TOOL: execute({ task }, signal)
    TOOL->>TOOL: runtime, depth, per-turn budget
    alt Auto-approve subagents is on in Settings > Tool
        TOOL->>TOOL: skip the dialog (logged as source=turn-flag)
    else approval is still required
        TOOL->>QUEUE: requestSubagentApproval(...)
        QUEUE-->>DIALOG: active request via useSyncExternalStore
        DIALOG-->>QUEUE: Approve / Deny / Escape / close
        QUEUE-->>TOOL: approved, denied, or cancelled
    end
    TOOL->>TOOL: acquire one of 5 in-flight slots
    TOOL->>NESTED: runSubagent (research tools only, 120s, 150k budget)
    NESTED-->>TOOL: report (capped at ~2k tokens) or error
    TOOL->>TOOL: release slot in finally
    TOOL-->>PARENT: { report, truncated? } or { error }
```

- **Delegation.** The parent model may hand one self-contained task to a nested `generateText` call that uses the parent's provider and model, read at execution time from `useChatStore` through a getter, so a model change mid-turn applies. The nested run inherits the parent system prompt (base prompt plus active instruction, skill, or agent) and adds its own focused instruction; it never receives the parent conversation history, compaction summary, or attachments. The report comes back as a normal tool result and is capped at `SUBAGENT_RESULT_TOKEN_CAP` (2,000 estimated tokens, about 8,000 characters, budget and truncation notes included) so it cannot overflow the parent context.
- **Approval is required per spawn call unless auto-approved.** A model-initiated spawn creates a pending request in `lib/subagent-approval.ts` before any nested request exists, and nothing runs until the user clicks Approve in `SubagentApprovalDialog`, which is mounted once in `Layout` so it stays visible across conversation switches and routes. Deny, Escape, the close button, and overlay clicks all resolve `denied`, which prevents the nested run and leaves the parent to answer anyway; stopping the parent turn, deleting the conversation, or an abort resolves `cancelled`, which also returns an error-shaped tool result the parent can answer around. The dialog is modal, so while a request is pending the only user actions are Deny and Approve (Escape, the close button, and an overlay click all count as Deny), and stopping the turn from the composer is not reachable; that is why stop/turn-end, conversation delete, and parent abort are the programmatic paths that cancel a pending request. A turn that ends without settling its request (a terminal stream error, for example) is cleaned up by `finishConversationTurn` (`hooks/chat-stream-lifecycle.ts`), which cancels every pending approval of that conversation so no dialog outlives its turn. Pending requests are a module-level FIFO queue with one visible head, so parallel spawn calls produce dialogs one at a time, in request order, and each resolves exactly once. `requestedAt` is informational only: array order defines the queue.
- **Escape and overlays.** Escape performs one action for dialog-like surfaces (a dialog, popover, combobox popup, or sheet): it dismisses that surface and does not stop the turn. The composer's window-level Escape shortcut ignores a key press whose target is inside a `[role="dialog"]` surface, and every Radix dialog and popover surface, the Base UI combobox popup used by the model selector, and a sheet set that role, so an Escape press that dismisses the approval dialog, the Settings dialog, a sheet, a popover, or a combobox popup dismisses only that surface and never also stops the parent turn; a dropdown menu (`role="menu"`) and a select (`role="listbox"`) do not match, so Escape with one of those open closes it and also stops the running turn, which is pre-existing behavior. The guard keys on the event target because Radix dismisses from a `document` capture listener, which resolves and empties the approval queue before the composer's `window` bubble listener runs, so the queue tells it nothing about what just happened. After a deny, a further Escape once the dialog has closed stops the turn like any other Escape. The consequence is intentional: while the approval dialog is open the only user actions are Deny and Approve, so a keyboard Stop takes two presses (Deny, then Escape), while turn end, conversation delete, and parent abort still cancel the turn directly.
- **The one bypass is the `Auto-approve subagents` switch in Settings > Tool.** It is a persistent localStorage boolean, read once when each assistant turn starts and threaded through `buildEnabledTools` into `createSubagentTool`. It is never model-controlled and never inferred from prompt text, and it covers the whole user turn, including the AI SDK's automatic in-turn stream retries. Because every turn starter reads it the same way, regenerate, edit, retry, and a queued drain use the setting that is current when that turn begins. A denied or cancelled approval returns before a slot is acquired, so an open dialog never holds one of the five slots.
- **Limits.** At most `SUBAGENT_MAX_PER_TURN` (5) subagents per parent turn, including the AI SDK's automatic in-turn stream retries, from a turn-scoped budget created once in `streamAssistantTurn` and threaded through `buildEnabledTools` into every tool instance; at most 5 running at once across the app from a module-level limiter; nesting depth 1 (`SUBAGENT_DEPTH`, enforced both by not registering the tool in the nested set and by an explicit guard); a 120s timeout (`SUBAGENT_TIMEOUT_MS`); a 150k estimated-token budget per run (`SUBAGENT_TOKEN_BUDGET`, checked per completed step through a custom `stopWhen`); and the ~2k report cap, which `boundReport` enforces on the final text, so the budget note is reserved inside the cap rather than appended past it. The budget is checked before approval and incremented only after a slot is acquired, so denied, busy, or early-returned calls consume no quota. The pre-flight token estimate and the budget note are guard rails that are hard to reach with the 8,000-character task cap, the 8,000-character `fetchUrl` cap, and the 4-step limit; they require temporarily lowering the constant to observe. Every limit failure is an error-shaped tool result, never a throw, and every acquired slot is released in a `finally`.
- **Excluded tools.** A subagent gets only `fetchUrl` and `webSearch` from `buildResearchTools`, gated by the same Settings > Tool switches as the parent: `spawnSubagent` would break the depth limit, `googleSearch`/`duckduckgoSearch` open a human-in-the-loop window a background run can never satisfy, `createPdf` writes files, `remember` writes to Turso, `recall` would surface stored personal memory into a report the parent never asked to retrieve, and `forget` deletes one row the parent never named. `lib/tools/research.ts` is a security boundary, not a convenience list. The registry builds that set once per turn and passes it by reference to the subagent tool, which uses the same object for its description and for the nested run, so a mid-turn Settings change cannot make them disagree. The tool description and the nested research instruction are both derived from that set, with separate search-plus-fetch, search-only, and fetch-only instructions, so a subagent is never told to fetch or search with a tool it does not have.
- **Provider session.** The nested run reuses the parent `conversationId` for the `x-opencode-session` header, so it reports the same Opencode Go provider session as the in-flight parent stream. No per-run suffix was added. This is a known behavior, not a resolved guarantee: it must be verified manually on a live Opencode Go provider, and only a confirmed conflict there would justify a per-run session suffix for the nested call.
- **Nothing about a run is persisted.** No `Message` field, schema, or Zustand slice was added, and a reload drops every pending approval and report. The only durable state is the `Auto-approve subagents` switch itself. Reports appear only inside the parent answer. Subagents are unavailable on Gemini providers, where tools are disabled entirely.
- Development builds log exactly one summary line per run (`steps`, tokens, duration, truncation, task length, and an `outcome` of `completed` / `empty` / `timeout` / `cancelled` / `rejected` / `failed`), emitted once from `runSubagent`'s `finally` after its inner run returns, so even an empty task, an oversized pre-flight rejection, or an already-aborted parent signal (logged as `cancelled`) produces a line. Each approval decision logs one line too (decision, source `dialog` / `turn-flag` / `abort`, conversation id, task length). The task text is never logged, and nothing is logged outside DEV builds.
