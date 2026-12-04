# Turnover for WebOS

Turnover links an assigned Field Service visit to an existing Property Management unit. A worker opens the assigned turnover, selects the room, and takes a before photo. Open issues, after photos and completion notes follow the same item through manager corrections and approval. The manager saves an illustrated report in WebOS Files under Documents.

Field Service owns visits and worker grants. Property Management owns portfolios, properties and units. Turnover keeps their immutable references, the accepted context, room evidence and review history. Original photos use the WebOS Files content store. The phone retains each queued photo in account-scoped IndexedDB until its upload is acknowledged. The assigned inspector and managing account can open the full inspection and its originals.

After returning a room item, the manager can choose **Assign contractor revisit** and select a second Field Service visit on the same job. The assigned contractor sees the room, the correction and the scheduled date. **Complete visit and send for review** records the contractor's note and the accepted Field Service revision together. Reopening Field Service shows the completed visit.

For an issue that prevents occupancy, choose **Hold leasing for this issue** and enter the reason. Assign a leasing reviewer to the unit. In a company workspace, the reviewer also needs a current whole-business review appointment. The reviewer sees each open hold and the unit's release status. The manager records how a hold was resolved. Once the inspection is approved and every hold is cleared, **Release unit for leasing** records the reviewer's identity and time. The approved PDF includes the inspection photos, completed revisits, and leasing status at export.

Run `npm ci --ignore-scripts` for the PDF writer and bundled fonts. WebOS packages the browser entry point with `scripts/build_viewer.mjs --turnover enabled` and includes the signed operations and PostgreSQL migrations in its pinned backend package. Apply migration 002 after Storage's business-workspace migrations, using the same restricted Files role as migration 001. This repository uses Git SHA-256.
