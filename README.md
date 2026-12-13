# Turnover for WebOS

## First minute

Sign in and open **Apps → Management → Turnover**. You need an assigned visit. If the list is empty, ask your manager to check the Field Service assignment and link the unit or cleaning contract. Choose **Refresh** afterward. If the list cannot load, choose **Retry**.

1. Open the assigned visit. Check the property and unit before entering anything.
2. Pick a room or type its name. Describe the issue and choose **Add open issue**. To document the condition with a picture, use **Take before photo**.
3. Choose **Edit item** to make a correction. **Work complete** requires a completion note. Choose **Save item**, or **Cancel** to keep the previous version.
4. An **Unsaved item** label marks a changed item. **Keep editing** or Escape returns to the draft when a close or navigation decision appears. **Discard changes** gives up the draft. This protection applies to the worker’s item form. Finish saving before you leave the browser.
5. Select **View before photo** or **View after photo**. Choose **Full size** and scroll to inspect the original, then **Fit photo** to see the entire frame. **Close photo** returns to the button that opened it.

### If a photo stays queued

Keep the original on the same device and browser profile. Return with the same account. Once connected, choose **Retry photo**. If the receipt does not match your original, leave the queue intact and check the report with your manager before retrying. A queued photo and a submitted report are separate steps.

### Coverage and limits

On 2026-12-13, isolated Chromium 141 rehearsals passed with SwiftShader software rendering at 390, 820 and 1366 CSS pixels and Intel UHD Graphics 620 at 390 and 1366 CSS pixels. They exercised an unassigned account, a failed list load and retry, worker input validation, edit and cancellation, saving and reopening, and photo recovery after a lost acknowledgement. A synthetic portrait card was checked at full size and fitted to the screen. The same origin and browser profile retained the photo across app restarts and kept it out of the second test account's queue.

The rehearsals used simulated assignments, storage responses and account sessions. They did not use a hardware camera or submit a report for review. Manager approvals, resident delivery, PDF export and live account permissions remain separate checks. This app exposes no desktop commands for agents.

## Workflow details

Turnover links an assigned Field Service visit to an existing Property Management unit. A worker opens the assigned turnover, selects the room, and takes a before photo. Open issues, after photos and completion notes follow the same item through manager corrections and approval. The manager saves an illustrated report in WebOS Files under Documents.

Field Service owns visits and worker grants. Property Management owns portfolios, properties and units. Turnover keeps their immutable references, the accepted context, room evidence and review history. Original photos use the WebOS Files content store. The phone retains each queued photo in account-scoped IndexedDB until its upload is acknowledged. The assigned inspector and managing account can open the full inspection and its originals.

After returning a room item, the manager can choose **Assign contractor revisit** and select a second Field Service visit on the same job. The assigned contractor sees the room, the correction and the scheduled date. **Complete visit and send for review** records the contractor's note and the accepted Field Service revision together. Reopening Field Service shows the completed visit.

For an issue that prevents occupancy, choose **Hold leasing for this issue** and enter the reason. Assign a leasing reviewer to the unit. In a company workspace, the reviewer also needs a current whole-business review appointment. The reviewer sees each open hold and the unit's release status. The manager records how a hold was resolved. Once the inspection is approved and every hold is cleared, **Release unit for leasing** records the reviewer's identity and time. The approved PDF includes the inspection photos, completed revisits, and leasing status at export.

For a move-in, first record the lease in Property Management and have the resident accept their relationship invitation in Account Management. From the approved Turnover inspection choose **Prepare move-in condition**, then select the lease and resident. The resident opens **Move-in condition**, reviews the room evidence, and can flag pre-existing damage with a photo. The manager records each decision and signs the reviewed condition. The resident then signs that exact edition. Both can save the agreed CSV to Files. The manager can send the same original through Records for the resident to accept and keep.

For contract cleaning, save the scope PDF in an active service contract in Contracts and schedule the initial visit in Field Service. The supervisor opens **Contract cleaning review** from Field Service, links the visit and contract, and selects the client. The cleaner records work by room. The supervisor can return one room with a reason and assign a follow-up visit. Reinspection acceptance records the supervisor’s signed result and makes the reviewed report available for delivery. The client can accept the report and exact contract PDF in Records and save both to Files.

Run `npm ci --ignore-scripts` for the PDF writer and bundled fonts. WebOS packages the browser entry point with `scripts/build_viewer.mjs --turnover enabled` and includes the signed operations and PostgreSQL migrations in its pinned backend package. Apply migrations 002 through 004 in order after Storage's business-workspace, Property Management's lease spaces, Contracts' catalog, and Records' original-document migrations. Use the same restricted Files role as migration 001. This repository uses Git SHA-256.
