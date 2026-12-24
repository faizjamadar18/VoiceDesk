# Two-call planner — status pill brief (phase 2)

Second task. Phase 1 (already implemented in the working tree) adds `TurnStage` and `AssistantServiceOptions.onTurnStage`. Read:

- `C:\Users\faizj\OneDrive\Desktop\Projects\incredible\AGENTS.md`
- `C:\Users\faizj\OneDrive\Desktop\Projects\incredible\docs\two-call-implementation-brief.md`
- `apps/desktop/src/main/assistant/types.ts` (`TurnStage`, `PlanContext.onStage`)
- `apps/desktop/src/main/assistant/service.ts` (`onTurnStage` option)
- `apps/desktop/src/main/notch-controller.ts`
- `apps/desktop/src/renderer/src/Notch.tsx`
- `apps/desktop/src/renderer/src/voiceos-notch/voiceos-notch-styles.ts` (activity tag CSS already exists: `.agent-notch-activity`, `.agent-notch-activity-tag`, `.is-running`, `.is-done`, `.agent-notch-activity-tag-icon`, `.agent-notch-activity-tag-label`, `.agent-notch-activity-tag-check`, `.agent-notch-activity-dot`)

## Goal

Show VoiceOS-style live activity steps in the notch while a local turn runs. Same logic as VoiceOS: each stage appends a running tag, the previous tag becomes done, the list clears when the turn settles. Use the existing CSS classes; do not invent a second visual language.

## Stage → pill mapping

| TurnStage | Tag label | State |
|---|---|---|
| `routing` | `Thinking…` | running |
| `route` | one tag per selected category, e.g. `Checking Gmail…`, `Checking Slack…` | running |
| `tool` | `Running <human tool label>…` (derive from tool name: `send_email` → `Send email`, `open_app` → `Open app`) | running |
| `tool_done` | mark that tool tag done | done |
| `answering` | `Writing the reply…` | running |

When a new stage arrives, mark every earlier running tag `done` first. Keep order oldest → newest. Cap the visible list at 4; if more, drop the oldest done tags first. Never drop a running tag.

Use the existing `categoryLabelFor` from `assistant/tool-menu.ts` for category words (`Gmail`, `Slack`, `Files`, …).

## 1. Shared types

In `apps/desktop/src/shared/types.ts`:

```ts
export interface NotchActivityStep {
  label: string
  state: 'running' | 'done'
}
```

Add `steps?: NotchActivityStep[] | null` to `NotchStatePayload` and `NotchActivity`.

## 2. NotchController

- Add `private turnSteps: NotchActivityStep[] = []`.
- Add `applyTurnStage(stage: TurnStage): void` (public), called from `index.ts`.
- Build the list per the mapping; emit the current state with the new `steps` via the existing `emit(...)` extras (extend `StateExtras`).
- Emit `phase: 'acting'`, current transcript, and a short `message` equal to the newest running tag's label.
- Reset `turnSteps = []` at the start of `runAction` / typed submit (where `emit('acting', ..., 'Working on it…')` is today, replace that fixed message with the staged flow) and on `handleActionResponse`, `fail`, dismiss, and new session.
- Keep the existing fixed-label behaviour as a fallback when no stages arrive.
- Do not change sound, media ducking, or timing behaviour.

## 3. Renderer

- `Notch.tsx`: read `steps` from the state payload, keep it in a ref/state, pass to `VoiceOsNotch`.
- `VoiceOsNotch.tsx`: add an optional `activitySteps?: NotchActivityStep[]` prop.
- Render the list in `thinking` mode, directly under the orb row, above the response/expanded area. Use the existing classes:

```tsx
{activitySteps.length > 0 && (
  <div className="agent-notch-activity" aria-live="polite">
    {activitySteps.map((step, i) => (
      <span
        key={`${step.label}-${i}`}
        className={`agent-notch-activity-tag is-${step.state}`}
      >
        <span className="agent-notch-activity-tag-icon">
          {step.state === 'done'
            ? <span className="agent-notch-activity-tag-check">✓</span>
            : <span className="agent-notch-activity-dot" />}
        </span>
        <span className="agent-notch-activity-tag-label">{step.label}</span>
      </span>
    ))}
  </div>
)}
```

- Motion: the CSS already animates running tags. Do not add new keyframes unless a class is missing. Respect `prefers-reduced-motion` if the existing sheet does.
- Hide the row when `steps` is empty, and when the notch leaves `thinking`.

## 4. Wiring

In `apps/desktop/src/main/index.ts`, pass to `new AssistantService({ ... })`:

```ts
onTurnStage: (stage) => {
  notchController?.applyTurnStage(stage)
},
```

`notchController` is created before `assistantService`, so this is safe. Keep the arrow lazy.

## 5. Tests

`notch-controller.test.ts` (extend existing):
- applying `routing` shows one running `Thinking…` tag.
- `route` marks it done and adds one running category tag per category.
- `tool` adds `Running …`; `tool_done` marks it done.
- `answering` marks all done.
- a new turn clears previous steps.
- no stages → old fixed `Working on it…` still works.

`Notch.test.tsx` (extend existing):
- renders running and done tags with the right classes.
- renders one tag per category.
- hides the row when the list is empty.
- does not render the row outside `thinking`.

Follow the existing test style in those files (jsdom pragma if required, testing-library queries).

## 6. Rules

- TDD: failing tests first, then implement.
- Run only the test files you touch + `npm --prefix apps/desktop run typecheck`.
- Do not change the router/planner logic from phase 1.
- Do not touch dictation, memory, or the HTTP contract.
- Stop and ask on any product/UX decision you cannot infer from this brief; otherwise decide implementation details yourself.

## 7. Report

Files changed, commands + results, and a short description of the final pill behaviour (tag order and labels) for the four example turns: send email, open Notepad, selected-text edit, read-last-email follow-up.
