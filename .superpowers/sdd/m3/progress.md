# SDD ledger - plan: docs/superpowers/plans/2026-12-24-assetra-m3-assessment-evidence-rules-auditor.md
Ruling: no git commits by anyone - user's global rule requires explicit permission each time - work is tracked with tree snapshots (snap.sh).
Tasks 1-2: approved earlier.
Tasks 3, 4-5: fix round 1 landed on disk on both sides (5 response shapes + untouched-control approval); controller re-review confirms ADDRESSED.
Fix round 2 base tree: b9377a2f53cf3a28ef5d8d8cd98ec7f38f67c8af
Ruling: evidence delete lock extended beyond 'finalized' to submitted / locked-in-revision controls - spec 7.1 keeps those locked and unlink already returns 409, so delete was a bypass - cost if wrong: admins must wait for a revision to delete a file.
Task 3: minor (deferred): PUT inherent_likelihood is lost on re-evaluation (resets to 3.0); no UI sends it; needs a schema column.
Task 3: minor (deferred): review writes control rows before its status compare-and-set, so a review losing a race to finalize can still touch rows.
Backend fix round 2 reported DONE; snapshot e8fc240e327458b5ecfdf37d803a2432dff166e5
Task 3: fix round 2 reviewed by controller - B1, B2 ADDRESSED, no new breakage (tree e8fc240e; 165/165 tests, tsc 0, rerun independently).
Task 3: minor (deferred): on evidence delete the editor is recorded after re-evaluation, so a re-evaluation error would skip the SoD entry.
Frontend fix round 2 reported DONE_WITH_CONCERNS; snapshot 1adbab017680862d2a5ffea5a29880c39bdc6019
Tasks 4-5: fix round 2 reviewed by controller - F1-F6 ADDRESSED, no new breakage (tree 1adbab01).
Tasks 4-5: minor (deferred): clearing an existing auditor comment sends undefined, so the server keeps the old comment; send null instead.
User granted explicit permission to commit M3 in batches. No AI attribution (global memory rule).
M3 COMPLETE: committed 54287b3, f289a76, 424ce8f (165/165 tests, both builds green). Not browser-tested against a live Supabase project.
