# Composio tool description review

Reviewed 2026-12-08 against local wrappers and official provider documentation. Only model-facing top-level descriptions changed; arguments, parameter descriptions, names, and behavior are unchanged.

[Provider registry](../../apps/desktop/src/main/assistant/composio/providers.ts) and [integration factories](../../apps/desktop/src/main/assistant/composio/integration.ts) expose 22 local wrappers across Calendar, Gmail, Google Drive (`googlesuper`), Notion, and Slack. The registry allows 30 raw Composio slugs; these are not 30 separate model-facing wrappers. Providers register only when connected and all configured slugs are advertised.

Description text totals: **1700 → 1338 characters** (362 fewer; 21.3% shorter). Counts exclude names, schemas, source-code quotes, and this note.

## Exact changes

| Tool | Before (exact) | After (exact) |
| --- | --- | --- |
| `calendar_list_events` | List upcoming calendar events and meetings on the user's schedule. | List events on the primary calendar within a time window. |
| `calendar_create_event` | Create a calendar event from an exact ISO 8601 start time, never a relative date. | Create a calendar event at an exact ISO 8601 time, not a relative date. |
| `calendar_move_event` | Move or reschedule an existing calendar event to an exact ISO 8601 start time. | Reschedule an existing calendar event to an exact ISO 8601 start time. |
| `calendar_cancel_event` | Cancel or delete an existing calendar event. | Delete a calendar event and notify guests. |
| `gmail_list_emails` | List the newest emails in the user's inbox, newest first. Only list unread if the user explicitly asks for unread emails. | List up to five recent email threads, newest first. Filter unread only when asked. |
| `gmail_read_email` | Read one email aloud; the newest matching email is position 1. | Read one email aloud; position 1 is the newest match. |
| `gmail_send_email` | Send a new email with a subject and body; pass an address or just a name. | Send a new email to an address or a name resolved from mail. |
| `gmail_reply_email` | Draft a reply to an existing email for the user to review and copy; never sends. | Draft a reply for review and copying only; never sends. |
| `gmail_create_draft` | Save an email draft without sending it; pass an address or just a name. | Save an unsent Gmail draft to an address or a name resolved from mail. |
| `drive_find_files` | Search Google Drive by file name, content, type, or folder name. | Find Google Drive files by name, type, or containing folder. |
| `drive_create_file` | Create a Google Doc, Sheet, Slides presentation, Markdown, or text file in Drive. Content is optional; a blank file is fine. | Create a Google Doc, Sheet, Slides, Markdown, or text file in Drive; content optional. |
| `drive_share_file` | Share a Google Drive file with someone by email and access level. | Share a Google Drive file by email with an access level. |
| `drive_delete_file` | Permanently delete a file or folder from Google Drive; deleting a folder takes its contents. | Permanently delete a Google Drive file or folder, including owned contents. |
| `notion_search` | Find Notion pages and databases by title, name, or keywords. | Find Notion pages and databases by title. |
| `notion_read_page` | Read the text, notes, and content on a Notion page. Use this when the user asks to read, see, or summarize a page by name or id. | Read text from up to 100 top-level blocks of a Notion page by name or ID. |
| `notion_query_database` | Read, search, and filter rows or entries from a Notion database or table. | Read rows from a Notion database by name or ID; no row filtering. |
| `notion_create_page` | Create a new Notion page inside a parent page or database, with a title and optional text. | Create a titled Notion page under a page or database, with optional Markdown. |
| `slack_send_message` | Send a Slack message to a channel or a person as a direct message. | Send a Slack message to a channel or person (DM). |
| `slack_schedule_message` | Schedule a Slack message to a channel or person for an exact ISO 8601 time. | Schedule a Slack channel or DM message at an exact ISO 8601 time. |
| `slack_read_messages` | Read the newest messages in a Slack channel or direct message, or one thread. | Read recent Slack channel or DM messages, or a thread. |
| `slack_open_dm` | Open a direct message with a person in Slack. | Open a Slack DM with a person. |
| `slack_reminder` | Create a Slack reminder from the text and an exact ISO 8601 time. | Set a Slack reminder at an exact ISO 8601 time. |

## Sources

Local implementations define the narrower wrapper behavior; upstream catalogs establish the available actions.

- **calendar** — [local wrapper](../../apps/desktop/src/main/assistant/composio/calendar.ts); [Composio catalog](https://docs.composio.dev/toolkits/googlecalendar), [patch](https://developers.google.com/workspace/calendar/api/v3/reference/events/patch), [delete](https://developers.google.com/workspace/calendar/api/v3/reference/events/delete).
- **gmail** — [local wrapper](../../apps/desktop/src/main/assistant/composio/gmail.ts); [Composio catalog](https://docs.composio.dev/toolkits/gmail), [filtering](https://developers.google.com/workspace/gmail/api/guides/filtering).
- **drive** — [local wrapper](../../apps/desktop/src/main/assistant/composio/drive.ts); [Composio catalog](https://composio.dev/toolkits/googlesuper), [search-files](https://developers.google.com/workspace/drive/api/guides/search-files), [create](https://developers.google.com/workspace/drive/api/reference/rest/v3/permissions/create), [delete](https://developers.google.com/workspace/drive/api/reference/rest/v3/files/delete).
- **notion** — [local wrapper](../../apps/desktop/src/main/assistant/composio/notion.ts); [Composio catalog](https://docs.composio.dev/toolkits/notion), [post-search](https://developers.notion.com/reference/post-search), [get-block-children](https://developers.notion.com/reference/get-block-children).
- **slack** — [local wrapper](../../apps/desktop/src/main/assistant/composio/slack.ts); [Composio catalog](https://docs.composio.dev/toolkits/slack), [chat.postMessage](https://docs.slack.dev/reference/methods/chat.postMessage/), [chat.scheduleMessage](https://docs.slack.dev/reference/methods/chat.scheduleMessage/), [conversations.history](https://docs.slack.dev/reference/methods/conversations.history/), [conversations.replies](https://docs.slack.dev/reference/methods/conversations.replies/), [conversations.open](https://docs.slack.dev/reference/methods/conversations.open/), [reminders.add](https://docs.slack.dev/reference/methods/reminders.add/).

## Findings and limits

- Gmail lists at most five threads from ten fetched messages, ignores `max_results`, and does not force an inbox filter. Unread-only remains opt-in. Recipient names resolve against mailbox messages. Reply creates a local review/copy card; it neither sends nor saves a Gmail draft.
- Calendar lists the primary calendar within a configurable window. Move/cancel name lookup checks at most 50 events from yesterday through 60 days ahead. Cancellation requests updates to all guests. Exact ISO time constraints remain.
- Drive search uses name, type, and containing-folder clauses, not full-text content search. Creation retains five formats and optional content; sharing grants user access and sends a notification. Deletion is permanent, including folder descendants owned by the user.
- Notion search is by title. Reading fetches one page of at most 100 top-level blocks without recursive traversal. Database queries pass an ID and page size, without row filtering. Creation requires a parent at runtime and forwards optional Markdown; direct parent UUIDs resolve as page type locally.
- Slack reads one page, sorted newest-first locally, with a limit of 1–100 (default 20) and at most three spoken entries. This cannot guarantee the newest replies across a paginated thread. Opening a DM opens/resumes the API conversation, not the Slack UI. Reminders target the connected user. Schedule/reminder runtime also accepts `delay_minutes`, already documented in parameters; their schemas still require `when`.
- Existing schema/runtime discrepancies above are documented, not changed in this copy-only task.

## Validation

TypeScript 5.9.3 no-emit project check passed: `apps/desktop/tsconfig.node.json`, 160 root files, zero diagnostics. Executed through the TypeScript API (`readConfigFile`, `parseJsonConfigFileContent`, `createProgram`, `getPreEmitDiagnostics`) in Node REPL; no terminal command or test suite ran. All 22 final descriptions match their reviewed source strings.

