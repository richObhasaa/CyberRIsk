# M3 Fix Round 2 - Frontend

Repo: C:\Users\geral\Documents\code\Projects\webdev\CyberRIsk (package: frontend/). Next.js 16 + React + TypeScript + Tailwind.
Files you may change: frontend/app/auditor/[assessmentId]/page.tsx, frontend/app/assessments/[id]/page.tsx, frontend/app/assessments/[id]/components/ControlCard.tsx. Another agent is editing backend/ at the same time: do not touch it.

## Auditor page: app/auditor/[assessmentId]/page.tsx

F1. Unsaved decisions get wiped. `loadData()` rebuilds every draft from the server, and it runs after verifying or rejecting evidence and on Refresh. An auditor who typed comments and then clicks Verify loses them.
- When reloading, keep every draft whose `dirty` is true; rebuild the others from the server. Use a functional state update so nothing typed during the request is lost.
- After a successful Save Reviews / Request Revision, the drafts that were actually sent must be reset from the server. Dirty drafts that were NOT sent (status still `pending` with a comment) must survive, and the notice must say how many still need an Approve / Request Revision decision.
- If a sent draft was edited again while the request was in flight, keep the newer edit.
- Switching to a different assessment or org must not carry drafts over.

F2. Finalize ignores unsaved decisions. Finalization is irreversible, but clicking Approve & Finalize with unsaved edits finalizes without them, e.g. an unsaved "Request Revision" is silently dropped.
- If any draft is dirty, do not open the drawer: show an error saying how many controls have unsaved review changes and to save them first. Repeat the guard inside `handleFinalize`.

F3. "Pending (Unreviewed)" cannot be saved once a control has a server decision (the API accepts only `approved` | `revision_required`), so clicking it is a silent no-op. Disable that button when the control's server `auditor_review_status` is not `pending`.

F4. A small "Unsaved" marker on each dirty control's Auditor Decision header.

## Workspace: ControlCard.tsx and app/assessments/[id]/page.tsx

F5. Auto-save loses answers. Today:
 a. The unmount cleanup cancels the 500ms timer, so picking a maturity and quickly switching function/filter discards the answer.
 b. The effect that syncs local state from `ca.*` runs after every save response. While the user keeps typing, the older response overwrites the newer text. The API also trims `contributor_note` and `na_justification`, so pausing after a space deletes the space.
 c. Overlapping saves for one control can land out of order.
Required:
- On unmount, a pending debounced save is sent immediately, not dropped.
- While the card has edits that are unsaved, in flight or failed, server values must not overwrite local fields. A trimmed echo of the user's own text must not change what is in the box. Changes that really come from elsewhere must still show when the card has no local edits.
- At most one request in flight per control; edits made meanwhile are coalesced so the latest payload is sent next. This must also hold across an unmount/remount of the same control, so keep the queue in the page (a ref keyed by control id), not in the card.
- "Saved" shows only when nothing is pending. After a failure keep the edit and offer a Retry button on the card.
- A failure after the card has unmounted must show in the page-level error, naming the control code. Remounting that control must show the user's unsaved edit, not the old server value.

F6. "Submit for Auditor Review" can fire while edits are unsaved. Disable it while any control has a pending, in-flight or failed save, with a short visible reason. Changing assessment or org clears the queue without sending edits to the wrong assessment: each queued save must keep the org id and assessment id it was made for.

## Rules
- Keep the current look; reuse existing class styles. Keep it as simple as these requirements allow. No new dependencies.
- No `any`, no localStorage. Follow React rules (no ref reads or writes during render; the repo's eslint checks this).
- Few comments, one line at most, only for a non-obvious reason.
- NEVER run git commit, add, stash, checkout, restore, reset or push. No docker. Never mention any AI tool in code or comments.
- Do not spawn subagents. There is no frontend test runner: do not add one. Trace each scenario above through your code by hand and write the trace in your report.
- Finish with, from frontend/: `npx tsc --noEmit`, `npx eslint app/auditor app/assessments`, `npm run build`. All must exit 0.
