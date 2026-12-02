# Idyllwild Shabbaton

Trip page served at **zemirots.com/idyllwild** by GitHub Pages from this folder.

- `index.html` is the whole site: the guest page plus the organizer dashboard, which opens from the lock button in the bottom corner.
- Shared data (guest list, paid status, to-dos, schedule, food, rides, photos) lives in Cloudflare KV. The Cloudflare Worker `idyllwild` handles only `zemirots.com/idyllwild/api/*` and `zemirots.com/idyllwild/img/*`.
- `worker.js` is that Worker's source, kept here for reference. Deploy changes to it from the Cloudflare dashboard (Workers & Pages → idyllwild). It needs a KV binding named `TRIP`. The organizer code is set in the Cloudflare dashboard, not in this repo.

To edit the page, change `index.html` and push. GitHub Pages republishes in about a minute.
