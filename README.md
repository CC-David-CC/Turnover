# Turnover for WebOS

Turnover links an assigned Field Service visit to an existing Property Management unit. A worker opens the assigned turnover, selects the room, and takes a before photo. Open issues, after photos and completion notes follow the same item through manager corrections and approval. The manager saves an illustrated report in WebOS Files under Documents.

Field Service owns visits and worker grants. Property Management owns portfolios, properties and units. Turnover keeps their immutable references, the accepted context, room evidence and review history. Original photos use the WebOS Files content store. The phone retains each queued photo in account-scoped IndexedDB until its idempotent upload is acknowledged. Only the active assigned worker and the managing account can open a report or its photos.

Run `npm ci --ignore-scripts` for the PDF writer and bundled fonts. WebOS packages the browser entry point with `scripts/build_viewer.mjs --turnover enabled` and includes the signed operations and PostgreSQL migration in its pinned backend package. This repository uses Git SHA-256.
