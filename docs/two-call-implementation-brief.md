# Two-call tool selection — implementation brief

Repo: `C:\Users\faizj\OneDrive\Desktop\Projects\incredible` (Windows, Electron + TypeScript, vitest).

Read `AGENTS.md` first. This is build mode: test-first for behaviour, focused tests only, ask instead of guessing on product decisions.

## Goal

Replace the single giant planner call with two calls:

1. **Call 1 (category router):** the user's exact words + a short category menu. Returns category IDs only.
2. **Call 2 (action planner):** the original request + only the chosen categories' tools. Returns a tool call or an answer.

Both calls use the user's configured provider and model. Reuse the existing tool execution, permissions, confirmations, follow-up synthesis, and provider support. Do not touch dictation or memory learning. No new multi-step execution engine.

## Non-negotiable behaviours

- Call 1 never receives: full tool definitions, selected text, images, saved memory, installed app names, full conversation history.
- Call 1 receives at most a small hint: previous action, active app, selection present (boolean), screenshot present (boolean), reminder visible (boolean).
- Router returns IDs only. It cannot execute anything.
- Call 2 receives only the chosen categories' specs.
- Only accept a tool call that was offered in call 2 and is still available.
- If router replies `unclear`, or the reply is invalid, ask one short clarifying question. Do not send the whole catalog.
- For `chat`, send no tools.
- Keep the existing follow-up synthesis (`synthesizeReadResult`) for read tools. Do not add a call just to announce success.
- Never retry an identical oversized request.
- No hard-coded tool-count limits (no `44`).

## Files you will touch

Backend only for this task:

- `apps/desktop/src/main/assistant/types.ts`
- `apps/desktop/src/main/assistant/groq.ts`
- `apps/desktop/src/main/assistant/planner.ts`
- `apps/desktop/src/main/assistant/registry.ts`
- `apps/desktop/src/main/assistant/tools.ts`
- `apps/desktop/src/main/scheduling/scheduling-tools.ts`
- `apps/desktop/src/main/assistant/composio/{gmail,calendar,drive,notion,slack}.ts`
- `apps/desktop/src/main/assistant/mcp/registry.ts`
- `apps/desktop/src/main/assistant/service.ts` (small progress plumbing only)
- New: `apps/desktop/src/main/assistant/tool-menu.ts`
- New: `apps/desktop/src/main/assistant/category-router.ts`
- New tests next to those files.

Do not touch `notch-controller.ts` or anything under `renderer/`; a second task owns the pill UI.

## 1. Category metadata

Add optional fields to `ToolSpec` in `types.ts`:

```ts
/** Stable category ID used by the two-call router. */
category?: string
/** Human label when the category is a connected server (MCP). */
categoryLabel?: string
```

Set `category` at each registration site:

| Category ID | Tools |
|---|---|
| `apps` | `open_app` |
| `writing` | `type_text`, `edit_text`, `draft_reply`, `create_prompt` |
| `local_files` | `search_files`, `create_file`, `create_folder`, `delete_file` |
| `information` | `web_search`, `get_weather`, `current_time`, `current_date` |
| `reminders` | every tool in `scheduling-tools.ts` |
| `screen` | `look_at_screen` (in `planner.ts`, `LOOK_AT_SCREEN_SPEC`) |
| `gmail` / `calendar` / `drive` / `notion` / `slack` | the tools built by each composio factory |
| `mcp:<serverId>` + `categoryLabel: <server name>` | tools registered by `mcp/registry.ts` |

## 2. Menu builder (new `tool-menu.ts`)

```ts
export interface ToolMenuEntry {
  id: string
  description: string
  tools: ToolSpec[]
}

export function buildToolMenu(
  specs: readonly ToolSpec[],
  options?: { chat?: boolean }
): ToolMenuEntry[]
```

- Operates on the specs already filtered by existing availability checks (`specsForContext` + `isToolAvailable`), plus `look_at_screen` when the planner would add it.
- Groups by `category`; unknown/missing category → skip (do not invent a group).
- Hides empty categories. Adds `chat` (no tools) when tools exist or when `chat !== false`.
- No cap.
- Fixed descriptions (one line each):
  - `apps`: open an installed application.
  - `writing`: type text, edit a selection, draft a reply in the active app, or create a prompt.
  - `local_files`: find, create, or delete files and folders on this computer.
  - `information`: web search, weather, current time and date.
  - `reminders`: local reminders, scheduled items, and notification actions.
  - `screen`: answer a question about what is visible on screen.
  - `gmail`: read, search, send, reply to, or draft email.
  - `calendar`: create, move, cancel, or list calendar events.
  - `drive`: find or read files in Google Drive.
  - `notion`: read, search, or create Notion pages and databases.
  - `slack`: read or send Slack messages.
  - `chat`: answer a question without using a tool.
  - MCP: use `categoryLabel` (server name) and list up to three tool names.
- Export a helper `categoryLabelFor(id)` used by the progress UI: `apps` → `Opening app`, `writing` → `Writing`, `local_files` → `Files`, `information` → `Looking it up`, `reminders` → `Reminders`, `screen` → `Reading screen`, `gmail` → `Gmail`, `calendar` → `Calendar`, `drive` → `Drive`, `notion` → `Notion`, `slack` → `Slack`, `chat` → `Thinking`.

## 3. Raw completion on the existing client

Add an optional method to `LlmClient` in `types.ts`:

```ts
complete?(
  prompt: string,
  options?: { system?: string; maxTokens?: number; temperature?: number }
): Promise<string>
```

- `GroqClient`: POST `${baseUrl}/chat/completions`, same headers/model, messages `[system, user]`, `max_tokens` (default 96), temperature 0, **no tools, no history**.
- `ProviderLlmClient`: same shape through its existing request path.
- `ResilientLlmClient`: try models in the same order/cooldown logic as `choose`, delegating to each client's `complete`. Throw only when every model fails.
- Keep it optional so existing test fakes still typecheck.

## 4. Router (new `category-router.ts`)

Use this prompt **verbatim** as the system message:

```
Choose which available category can handle the user's request. Prefer one category. Choose two only if both are needed or both are plausible from the wording and context. Choose chat for an ordinary question that needs no tool. If you cannot tell what the user means, return unclear. Use only IDs from the supplied menu. Return JSON only: {"categories":["id"]} or {"categories":[],"status":"unclear"}. Do not answer the user or perform the action.
```

User message:

```
Categories:
<id> — <description>
...

Context:
active app: <name> | text selected: yes/no | screenshot attached: yes/no | reminder visible: yes/no
previous action: <one short line, optional>

Request: "<exact transcript>"
```

- Omit context lines that are unknown/empty. Cap the previous action at ~160 chars.
- `maxTokens: 96`, `temperature: 0`.
- Parse defensively: strip code fences, take the first JSON object, accept `{"categories":[...]}` (optionally `status`).
- Validate: strings only, dedupe, keep only IDs present in the menu, keep at most 2. If none remain → `{ status: 'unclear' }`.
- Never throw from parsing; return `unclear`.

```ts
export type RouteResult =
  | { status: 'ok'; categories: string[] }
  | { status: 'unclear' }

export async function chooseCategories(
  client: LlmClient,
  transcript: string,
  menu: readonly ToolMenuEntry[],
  hint: RouterHint
): Promise<RouteResult>
```

`RouterHint`: `{ activeApp?, previousAction?, hasSelection?, hasScreenshot?, hasReminder? }`.

## 5. Planner

In `GroqPlanner.plan`:

1. Build `registrySpecs` exactly as today (availability/toggles), then append `LOOK_AT_SCREEN_SPEC` as today.
2. Build the menu from those specs.
3. If the menu is only `chat` (no tools), skip call 1 and call the worker with `[]`.
4. Otherwise call `chooseCategories(...)` with a hint from `PlanContext`:
   - `activeApp` — new optional `PlanContext.activeApp?: string | null`
   - `previousAction` — first line of `history[history.length - 1]` if any
   - `hasSelection` — `Boolean(context.selectedText?.trim())`
   - `hasScreenshot` — `Boolean(context.images?.length)`
   - `hasReminder` — `Boolean(context.activeNotificationContext?.trim())`
5. On `unclear` → return `{ kind: 'answer', message: "I'm not sure what you'd like me to do — could you say that again?" }` (exact wording your call, keep it short; do not call the worker).
6. Else take the union of the chosen entries' tools (chat contributes none). If `chat` plus tools, use the tools. If the union is empty → chat: call the worker with `[]`.
7. Call `client.choose(transcript, chosenSpecs, history, selectedText, activeNotification, images)` as today.
8. Validate: a returned call whose name is not in `chosenSpecs` is ignored; if no valid call and no content → `{ kind: 'none', message: "I couldn't find a tool for that." }`.
9. Keep the existing `look_at_screen` → `{ kind: 'screen' }` mapping.

Prompt split in `buildAssistantSystemPrompt`:

- Add `activeCategories?: ReadonlySet<string>`.
- Move the provider-specific routing text (Gmail, Notion, Slack paragraphs) into blocks emitted only when the matching category is active.
- When all categories are active, output must remain functionally identical to today (same rules, no duplicated sentences). Keep the base prompt focused on voice tone, tool-first policy, date/time math, and safety.
- Do not send the memory block to call 1 (it already only goes to the worker).

## 6. Oversized requests

In `GroqClient` and `ProviderLlmClient`:

- Detect HTTP 413 and throw a distinct `GroqRequestTooLargeError` (`name: 'GroqRequestTooLargeError'`, keep the status).
- In the planner call path, catch it once: rebuild the request with history dropped and images dropped. If nothing was dropped (nothing to shrink), do not retry. Never send an identical oversized body twice.
- In `ResilientLlmClient`, put a model that returned 413 on the same cooldown as a 429.
- Add a token-budget estimate helper (`estimateTokens(text) ≈ ceil(chars / 4)`) used only for logging/tests; label it an estimate in output.

## 7. Progress plumbing

Add to `types.ts`:

```ts
export type TurnStage =
  | { kind: 'routing' }
  | { kind: 'route'; categories: string[] }
  | { kind: 'tool'; tool: string; label: string }
  | { kind: 'tool_done'; tool: string }
  | { kind: 'answering' }
```

- `PlanContext.onStage?: (stage: TurnStage) => void`.
- `GroqPlanner` emits `routing`, then `route`, then (after validation) `tool` is emitted by the service, not the planner.
- `AssistantServiceOptions.onTurnStage?: (stage: TurnStage) => void`.
- In `runAct`, pass it into the plan context and emit `tool` before executing the chosen tool, `tool_done` after, and `answering` before any follow-up synthesis. Keep this minimal; the UI task consumes it.

Do not change any existing public ActionResponse shape.

## 8. Tests (TDD; write failing tests first)

Use existing conventions (`FakeLlmClient` style fakes, no network, no paid key). Add:

`tool-menu.test.ts`
- hides empty categories
- built-in mapping for every category
- one entry per connected service, only connected ones
- one entry per MCP server, label = server name
- includes `look_at_screen`
- no tool-count cap

`category-router.test.ts`
- parses one and two IDs
- strips fences
- `unclear`
- invalid IDs → unclear
- more than two → first two
- never throws

`planner.two-call.test.ts`
- records both calls; call 1 has zero tools, no selection text, no images, no installed app names, no history
- call 2 contains only the chosen category's specs
- "open Slack" → `apps`, call 2 offers `open_app`, not Slack tools
- "send a Slack message" → `slack`
- "draft a reply here" with selection + editable → `writing`
- "save a Gmail draft" → `gmail`
- selected-text edit → `writing`, `edit_text` offered
- follow-up "reply to her" → call 1 hint contains the previous action; call 2 offers Gmail tools
- unavailable tool: menu has no Gmail, router says gmail → clarify, zero worker calls
- unclear → clarify, zero worker calls
- returned tool not in chosen specs → ignored
- oversized: 413 on the worker → one retry with a smaller body, never identical

Also measure and `console.log` in one test: `estimateTokens` for call 1 and call 2 bodies, and the number of calls per turn. Label estimates.

## 9. Commands and reporting

- `npx vitest run <the files you added/changed>` from repo root.
- `npm --prefix apps/desktop run typecheck` (or the repo's typecheck script) for the touched code.
- Report: files changed, test command + result, estimate table (call 1 tokens, call 2 tokens, calls per turn), and anything you could not verify.

## Style

- Match the existing code style: 2-space indent, no semicolons, single quotes, sorted-ish imports.
- No new dependencies.
- No reformatting unrelated code.
- Keep functions narrow and pure where possible.
