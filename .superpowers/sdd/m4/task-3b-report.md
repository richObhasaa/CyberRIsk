# M4 Task 3b report - dashboard, carry-forward UI, confirm step, cleanup

Status: DONE_WITH_CONCERNS (uncommitted; nothing under backend/ touched by this part)

## Files
Modified
- app/dashboard/page.tsx: `LiveOverview` (keyed by org, alive guard) from `dashboardApi`: active assets, average latest scan score (with "x of y assets scanned"), active and finalized assessments, pending auditor reviews (admin, lead, auditor; links to /auditor for auditors, /assessments otherwise), overdue items, open POA&M by priority, recent scans. Upcoming M4 placeholder removed. Org creation, switcher and invite links kept; the new-org dialog now uses `Modal` (Escape closes).
- app/assessments/page.tsx: create dialog on `Modal` (Escape); "Carry forward from previous finalized audit" select (finalized, same framework by `framework_id`); asset section explains and offers "use the same assets as the earlier audit" (ticked: no `asset_ids` sent; unticked: the selection is sent); note that target maturity only applies to new controls; after creating with carry-forward a result dialog shows carried, skipped and "Needs fresh evidence" lists, then "Open workspace" (closing it also goes to the workspace). Page remounts per org; responses after unmount ignored, and navigation after create is skipped if the org changed. Report link on finalized cards was already there.
- app/assessments/[id]/page.tsx: see "Confirm step". Also `needsFreshEvidence` banner, remount per org and assessment, load sequence guard (older or late loads dropped), unconfirmed counts, submit blockers, 422 text. "View Final Report" link when finalized already existed.
- app/assessments/[id]/components/ControlCard.tsx: badge, explanation, Confirm button.
- app/auditor/[assessmentId]/page.tsx: `auditor_comment: d.comment.trim() || null` (cleared comment is sent as null).
- app/lib/poamUi.ts: `buildOwnerLabeler(members: OrgMember[] | null, ...)`; null (list not loaded) gives "Name unavailable", "Former member" only when the list loaded and the person is absent.
- app/poam/page.tsx, app/assessments/[id]/report/page.tsx: members state is `OrgMember[] | null`, set only when the list loaded (PDF uses the same labeler).
- app/components/Modal.tsx: optional `wide`.
Created: app/components/RenewalList.tsx (shared list of files to renew, text only).
Deleted: app/bot/page.tsx, app/components/ChatbotInterface.tsx, public/image.png and public/send.png (only the chatbot used them; searched first). No link to /bot remained (Navbar had none).

## Confirm step design
Queue entry (`SaveEntry`) has `payload` (replaced by every edit) and a separate sticky `confirm` flag. When sending: `sending = confirm ? {...payload, confirm_carried_over: true} : payload`, and `sentConfirm` is remembered. On success only `if (sentConfirm) e.confirm = false`. Failure keeps it. The view mirror (`ControlSaveView`) carries `payload` as before, plus `confirming`, so a remounted card still starts from the queued answer and shows "Confirming...".
Card: `carried_over_unconfirmed` shows badge "Carried over - confirm" for anyone; the Confirm button only when `isEditable` (role and status rule already used for editing: draft, or revision_required on controls sent back; approved or locked controls get none). Confirm sends `currentPayload()` = answer as shown (applicable, claimed, N/A justification, note) with no debounce.

## Traces
1. Confirm, then a note within 500 ms. Click: `queueEdit(confirm=true)`: payload P1, rev 1, confirm=true, timer cleared, `runSave` starts at once, request R1 = P1 + confirm. Note typed: `queueEdit(false)`: payload P2, rev 2, confirm still true, 500 ms timer. R1 succeeds: savedRev 1, `sentConfirm` true so confirm=false, setControls clears the badge. Timer fires: `runSave` is called; the loop sends P2 with no confirm. If R1 fails instead: `e.rev !== sentRev`, so `continue`, and the next send is P2 + confirm (flag still set). Either way the server gets one confirm.
2. Confirm while a save is in flight. Request A (rev 1, no confirm) is flying. Click: payload replaced, rev 2, confirm=true, `runSave` returns (inFlight). A succeeds: sentConfirm false, flag kept; loop sends rev 2 payload + confirm. If A fails the same `continue` path applies. A double click while a confirming request flies leaves one redundant later payload without confirm; the server already confirmed.
3. Confirm, save fails, Retry. Request fails with `rev === sentRev`: error set, phase "failed", `confirm` untouched, `confirming` shown but the card treats failed as not confirming (button re-enabled). Retry (`handleRetryControl`) clears error and calls `runSave`; the loop sees rev > savedRev and sends payload + confirm. On success flag clears, later payloads omit it.
4. Change the answer on an unconfirmed control. Normal debounced edit, no confirm flag. The server clears `carried_over_unconfirmed` for a different claimed/applicable value; the response replaces `controlAssessment`, so badge, button, header count and sidebar count drop. Selecting the same level again or typing a note leaves it unconfirmed (server rule); the card text says editing the note does not confirm.
5. Switch function right after Confirm. Confirm already went out immediately, so nothing is waiting on a debounce. The card unmounts and `onFlush` calls `flushEntry` (nothing pending or a no-op). The request response updates `controls` by scope check (org and assessment), not by card, so counts and badges update with the card gone. Back on that function, the card remounts: in flight it reads the queue payload and shows "Confirming..."; after success it reads server values.
6. Submit with one unconfirmed control. `canSubmit` is false (button disabled, `submitBlockers` list printed in the header, e.g. "1 carried-over control still needs to be confirmed..."; the header also says "1 control to confirm" and the sidebar function shows "1 to confirm"). If a stale tab gets through, the server's 422 `INCOMPLETE_ASSESSMENT` `details.unconfirmed_carried_over` ids are mapped to control codes and shown as "The assessment was not submitted. These carried-over controls still need to be confirmed (press Confirm, or change the answer): GV.OC-01, ..." (also missing answers and N/A justifications), then the workspace reloads.

## Verification
From frontend/: `npx tsc --noEmit` 0, `npx eslint` on app/assessments, app/dashboard, app/auditor, app/lib, app/poam, Modal.tsx, RenewalList.tsx 0 (no warnings), `npm run build` 0. No test runner and no running backend here, so none of this was exercised in a browser; the traces above are from reading the final code.

## Concerns
- `npx eslint app/components` as a whole still reports old errors in files I did not touch (FlipFeatureCard, landingBackground, etc.).
- The landing page (app/page.tsx) still has a marketing card "AI-Driven Security Chatbot". It is text, not a link, so I left it; it now describes a removed feature.
- Carried asset set is not shown in the create dialog (the list API does not give the earlier audit's assets): the checkbox says "same assets as the earlier audit". Unticking sends the chosen ids, defaulting to production assets like a fresh audit.
- `carryForwardSummary` is shown once at creation; later the workspace banner (from `needsFreshEvidence`) is the source of truth. It is refreshed after link and unlink of evidence and on Refresh, not when evidence is changed on another page.
- Dashboard tiles link to /poam; the tracker has no URL parameter for the overdue filter.

## Fix round 1
Files: app/assessments/[id]/page.tsx, app/assessments/[id]/components/ControlCard.tsx.

I1. Reload no longer reverts a newer saved answer. `runSave` success (scope matches) stores `{record: res.controlAssessment, n: ++saveCounter}` per control id in `savedRecords`. `loadWorkspace` remembers `startedAt = saveCounter` when it starts; when its response lands, any control whose stored `n > startedAt` keeps the saved record instead of the loaded one. Older entries are not used (n <= startedAt), so a load that started after the save wins and teammates' changes show. Controls with pending, in-flight or failed edits are unchanged (the card ignores server values while the queue is not "saved").
- Order A, save response first: load starts (startedAt = 5), save succeeds (n = 6, setControls with new record), then the load returns with the old answer: control has n 6 > 5, so the saved record is used. Card keeps the new answer and flag; a later note edit sends the new answer.
- Order B, load response first: load starts, response arrives with the old answer and is applied (no saved entry newer than startedAt yet), then the save succeeds and setControls writes the new record on top. Correct.
- A load that starts after the save: startedAt >= n, so the load's data is used.

I2. `canEditControl(item)` replaces the role-only check and mirrors `assertContributorAccess`: org_admin and security_lead true; auditor false; contributor true if `assigned_to === user.id`, or org `audience_tag` (from `useOrg().activeOrg`) equals `item.audience_tag`, or the control is unassigned and the contributor has no tag. The result feeds ControlCard's `canEditRole`, so answers, N/A, note, Confirm, and evidence attach and unlink (all behind `isEditable`) follow it. Refused controls show "Assigned to someone else - view only" (or "Not in your audience - view only" when unassigned).
- Assigned to me (tag any): editable, even when the audience differs.
- Audience tag equals the control's tag, assigned to someone else or nobody: editable.
- Unassigned and I have no audience tag: editable.
- Refused: assigned to another user and tag differs or none; or unassigned and I have a tag that differs. Inputs disabled, no Confirm or evidence buttons, view-only line shown (badge "Carried over - confirm" still shown as information).
Submit blockers are only rendered for org_admin and security_lead and the button only for them, so a contributor never sees blocker text; the header "N controls to confirm" count still reads correctly for them.
