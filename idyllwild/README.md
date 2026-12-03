# Idyllwild Shabbaton

Trip page served at **zemirots.com/idyllwild** by GitHub Pages from this folder.

- `index.html` is the whole site: the guest page plus the organizer dashboard, which opens from the lock button in the bottom corner.
- Shared data (guest list, paid status, to-dos, schedule, food, rides, photos) lives in Cloudflare KV. The Cloudflare Worker `idyllwild` handles only `zemirots.com/idyllwild/api/*` and `zemirots.com/idyllwild/img/*`.
- `worker.js` is that Worker's source, kept here for reference. Deploy changes to it from the Cloudflare dashboard (Workers & Pages → idyllwild). It needs a KV binding named `TRIP`. The organizer code is set in the Cloudflare dashboard, not in this repo.

To edit the page, change `index.html` and push. GitHub Pages republishes in about a minute.

## Receipts

Organizers scan receipts from the dashboard (the camera button in the phone tab bar, or the Receipts tab). Each receipt records the department (a cost line), who bought it, the amount, the store and the date. Receipts replace the estimate on their cost line, and anything a person bought comes off what they owe.

- Receipt details are stored with the private dashboard data. Photos go to `/idyllwild/api/admin/rc/…` (PIN only) once the current `worker.js` is deployed. Until then they fall back to the image store under an unguessable name.
- Automatic reading needs a Worker secret named `ANTHROPIC_API_KEY` (an Anthropic API key). Without it, receipts still save and the amount is typed in by hand. Optional variable `CLAUDE_MODEL` picks the model (default `claude-haiku-5-5`).
