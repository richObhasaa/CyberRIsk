# M3 Fix Round 2 - Frontend report

Status: DONE_WITH_CONCERNS. Nothing committed. Only the three permitted files changed.

## What changed

### frontend/app/auditor/[assessmentId]/page.tsx
- Drafts now live in `draftState = { scope, map }`, scope being `orgId/assessmentId`. `drafts` is derived: it is the map only if its scope equals the current scope, otherwise an empty constant. A different assessment or org therefore starts with no drafts.
- New helpers: `serverDraft(control)`, `sameDecision(a, b)`, `unsavedMessage(n)`.
- `updateDraft` sets `dirty = !sameDecision(next, serverDraft(control))`. A draft edited back to the server value is clean again, and the marker and finalize guard stay honest. It uses a functional update.
- `loadData(sent?)`:
  - The functional update keeps every draft with `dirty === true`, except one that is in `sent` and is still the same object as when it was sent (not edited since).
  - Other drafts are rebuilt from the server.
  - A response whose scope no longer matches `scopeRef` is discarded: no state, error or loading writes.
- `handleSaveReviews` records the sent drafts in a `Map`, counts dirty drafts that were not sent, and appends "N control(s) still need an Approve / Request Revision decision." to the notice. It then calls `loadData(sent)`.
- F2: the Approve & Finalize click and `handleFinalize` both refuse when `dirtyCount > 0`. The click sets the page error and does not open the drawer; the guard in `handleFinalize` sets `finalizeError`.
- F3: the Pending button is disabled when the server `auditor_review_status` is not `pending`.
- F4: an "Unsaved" chip beside the Auditor Decision label while `d.dirty`.
- Removed one unused variable (`ca` in `handleSaveReviews`) that lint flagged.

### frontend/app/assessments/[id]/page.tsx
The autosave queue now lives in the page.
- `queueRef`: Map keyed `org:assessment:control`. Each entry holds orgId, assessmentId, controlId, code, latest `payload`, `rev`, `savedRev`, `inFlight`, `error`, `reported` and the debounce `timer`.
- `saveView` state mirrors the queue for rendering, with phase `pending | saving | saved | failed`.
- `handleEditControl` stores the latest payload, bumps `rev`, clears the error and restarts the 500 ms timer.
- `runSave` allows one request at a time per entry.
  - It loops while `rev > savedRev`, so edits made during a flight coalesce into the next send of the latest payload.
  - On failure with no newer edit it stops with `error` set (Retry state).
  - On failure with a newer edit it continues with the newer payload.
  - `setControls` runs only when the entry's scope equals the current scope.
  - After the card has unmounted, a failure sets the page error `Could not save <code>: ...`. A later successful save clears that page error if it is still the same message.
- `handleFlushControl` (stable) sends a pending debounced edit at once; the card calls it on unmount. A page effect cleanup flushes all entries when org or assessment changes or the page unmounts. Entries keep their own org and assessment ids, so edits go to the assessment they were made for.
- `handleRetryControl` re-runs a failed entry.
- `visibleRef` (updated in an effect from `filteredControls`) tells `runSave` whether the card is mounted.
- F6: `unsavedCount` counts view entries in the current scope that are not `saved`. It disables Submit, appears as a visible "N controls with unsaved or failed saves" line and in the button title, and is guarded again inside `handleSubmitForReview`.

### frontend/app/assessments/[id]/components/ControlCard.tsx
- Removed the local timer, `saveState` and `didMountRef`. The `onSave` prop is replaced by `save`, `onEdit`, `onFlush` and `onRetry`. `ControlSaveView` is exported.
- Initial state comes from the unsaved payload when `save.phase !== "saved"` (remount shows the user's edit); otherwise from the server record.
- The server-sync effect does nothing while `hasLocalEdits`. When it does run, text fields are replaced only if `local.trim() || null` differs from the server value, so a trimmed echo keeps the user's spaces.
- The indicator shows Saving for pending and saving, Saved only for the `saved` phase, and Save failed plus a Retry button for `failed`. The error text comes from the local error or the queue error.

## Scenario traces

F1 Auditor drafts survive reload
1. The auditor types a comment on control A; `updateDraft` makes A dirty because it differs from the server.
2. Verify evidence calls `loadData()` with no `sent`.
3. In the functional update, A has `cur.dirty` and `sent?.get(A)` is undefined, which is not equal to `cur`, so A is kept. Clean drafts are rebuilt.
4. Refresh behaves the same.
5. Save Reviews:
   - B (Approve) is sent and A (pending plus comment) is skipped.
   - `sent = {B: draftB}`, and `unsent = 1`.
   - After the API call the notice reads "Control reviews saved. 1 control still needs an Approve / Request Revision decision."
   - `loadData(sent)` then runs. B is rebuilt, because `sent.get(B) === cur`. A is kept, because it is dirty and not sent.
6. If B was edited during the request, `updateDraft` created a new object, so `sent.get(B) !== cur` and the newer edit is kept.
7. Switching assessment or org changes `scope`. The derived `drafts` is empty immediately. A late response for the old scope is dropped by the `scopeRef` check, and `draftState.scope` is overwritten only by a load of the current scope.

F2 Finalize guard
- With `dirtyCount > 0`, clicking Approve & Finalize sets the error "N controls have unsaved review changes. Save reviews before finalizing." and the drawer stays closed.
- If the drawer were somehow open, submitting hits the same check in `handleFinalize` and sets `finalizeError` before any API call.
- With `dirtyCount = 0` the original flow runs.

F3 Pending button
- A control whose server status is `approved` or `revision_required` has the Pending button disabled.
- A server-pending control still allows Pending. Choosing Approve then Pending returns the draft to the server state and `dirty` goes false.

F4 Unsaved chip
- The chip renders when `d.dirty`.
- It clears after a save and reload, or when the draft is edited back to the server value.

F5 Workspace autosave
- a. The user picks maturity 3 and quickly switches function.
  1. `onEdit` queues the payload (`rev = 1`) and starts the page timer.
  2. The card unmounts, so its cleanup calls `onFlush`.
  3. `flushEntry` clears the timer and calls `runSave`, so the request goes out immediately.
  4. The page timer would have fired anyway; it lives in the page, not the card.
  5. Remount while the entry is pending, saving or failed: the card initializes from `save.payload`, not the old server value.
- b. Typing "abc " and pausing.
  1. The payload is `"abc "`, and the server echoes `"abc"`.
  2. `setControls` updates `ca.contributor_note`.
  3. If a newer edit exists, the phase is not `saved`, so `hasLocalEdits` is true and the sync effect returns early.
  4. If there is no newer edit, the phase is `saved`, the effect runs, and `"abc ".trim()` equals `"abc"`, so the text is kept.
  5. A change from elsewhere that differs from the trimmed local text is adopted when there are no local edits.
- c. Overlapping saves.
  1. A second edit during a flight only bumps `rev`.
  2. `runSave` is already running (`inFlight`), so it ignores the new call.
  3. When the first request returns, the loop sees `rev > savedRev` and sends the latest payload.
  4. The queue is per `org:assessment:control` key in `queueRef`, so it survives card unmount and remount.
- d. Failure.
  1. Card mounted: phase `failed`, "Save failed" with a Retry button and the error text, and the edit is kept.
  2. Card unmounted (not in `visibleRef`): the page error "Could not save <code>: ..." appears.
  3. Remounting the card shows the edit with Retry.
  4. Retry clears the error and calls `runSave`. On success the page error is cleared if it is still the same message.
  5. "Saved" shows only when `phase === "saved"`: no pending edit, no in-flight request, no error.

F6 Submit disabled
- `unsavedCount` counts entries in the current scope whose phase is pending, saving or failed. While it is above zero, `canSubmit` is false, the amber reason text shows, and `handleSubmitForReview` returns early.
- Changing the assessment or org: the effect cleanup flushes all entries, and each is sent with its own stored org and assessment ids.
- The view is filtered by the new scope, so old entries neither block Submit nor appear on cards.

## Commands (from frontend/)
- `npx tsc --noEmit`: exit 0
- `npx eslint app/auditor app/assessments`: exit 0, no warnings
- `npm run build`: exit 0

## Concerns
- A dirty draft on a control with `status: pending` and a comment can never be saved, since the API only accepts approve or revision. It blocks Finalize until the auditor picks Approve or Request Revision, or edits the draft back to the server value (which makes it clean).
- A save that fails for an old org or assessment after the user has switched away is not shown to the user, because only current-scope failures reach the page error.
- The queue tolerates a brief window after a scope change in which the old controls are still displayed. Entries carry the loaded assessment's ids (`assessment.organization_id`, `assessment.id`), so they cannot go to the wrong assessment.
- Nothing was exercised in a browser. The scenarios above were traced by hand against the final code, and the build, type check and lint pass.
