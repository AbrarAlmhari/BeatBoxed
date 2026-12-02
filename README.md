# Beatboxed

A music community web app. People rate and review songs, follow friends and artists, build playlists and profiles, discover music, and ask **Beatie**, the app's music buddy, to explain a song, explain a lyric line or translate the lyrics.

CSC 305 team project — Imam Abdulrahman Bin Faisal University, Semester 1 2026/2027.

## Main features

- **Accounts:** sign up with email and password (confirmed by email), log in, forgot and reset password, and a seven-step welcome (username, profile, music tags, people, artists, songs, a first review) with an optional guided tour.
- **Home feed:** reviews in For You and Following tabs, a review composer, the song of the week, and a daily mood check-in that suggests a song from four questions.
- **Explore and search:** songs, artists and people, in English or Arabic, with Trending, For You and Recently viewed rails.
- **Song, album and artist pages:** song details, a 30-second preview, lyrics, reviews, and Beatie on the Song page.
- **Ratings and reviews:** 5 stars with an optional written review; likes, comments and one level of replies, with @mentions.
- **Profiles:** reviews, playlists, listening stats and genres, likes, followers and following, and private accounts.
- **Library and playlists:** liked songs, followed artists, playlists with covers, sorting and filters.
- **Social:** one-way follows (follow requests for private accounts), muting, reporting, and notifications.
- **Beatie:** explains songs and lines, chats about a song and translates lyrics, through Groq on the server, with daily limits per user and for the whole app.
- **Settings:** translation language, privacy, notifications and muted accounts. Arabic text is shown right to left throughout.

## Tech stack

- **Frontend:** React 19, TypeScript, Vite 6, Tailwind CSS v4, React Router 7.
- **Backend:** Supabase — Postgres (with row-level security), Auth, Storage, Edge Functions (Deno), pg_cron and Vault.
- **Music data:** Spotify Web API (Client Credentials, server side only), Deezer for popularity and previews, lrclib.net for lyrics, Wikidata and MusicBrainz for artist genres.
- **AI:** Groq, called only from the `beatie` and `song-vibes` Edge Functions.
- **Tests:** Playwright end-to-end tests (desktop Chrome and a Pixel 7 phone), and Deno tests for the Edge Functions.
- **Hosting:** Vercel (the frontend) and Supabase (everything else).

## Folder map

```
src/
  pages/        one file per screen (Home, Explore, Song, Profile, ...)
  components/   UI pieces, grouped by feature (feed, profile, beatie, ui, ...)
  lib/          data access, auth, player, settings; config.ts holds the app's limits
  hooks/        shared React hooks
  styles/       index.css: Tailwind v4 theme tokens (colours, type, spacing)
  assets/       logo, icons and Beatie's artwork
  content/      static text (the About page)
supabase/
  migrations/   the database schema, in order (0001 ... 0062)
  rollbacks/    an undo script for each migration that changes live data
  functions/    Edge Functions (Spotify, lyrics, genres, Beatie, song labeller);
                _shared/config.ts holds their limits, timeouts and default models
e2e/            Playwright tests; fixtures.ts mocks Spotify for every test
scripts/        one-off data scripts (catalog seed, popularity and genre backfills)
docs/           design system, data model, API notes, feature map, mockups
public/         static files served as-is (team photos)
```

## Requirements

- Node.js 20 or newer (tested with Node 24) and npm.
- A Supabase project with the migrations applied and the Edge Functions deployed (see "Backend" below). The app talks to it directly; there is no other server.

## Run the app locally

```bash
npm install
cp .env.example .env.local     # Windows Command Prompt: copy .env.example .env.local
# then fill in VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env.local
npm run dev                    # http://localhost:5173
```

- Only the two `VITE_SUPABASE_*` values are needed to run the app. Spotify, Groq and the other keys are Supabase secrets, used by the deployed Edge Functions, so they never go in the browser.
- Without the two values the app starts but can't load data; the browser console says which values are missing.
- npm 11 may print an `allow-scripts` warning about esbuild during install. It's harmless: the build works without that script.

Other commands:

| Command | What it does |
| --- | --- |
| `npm run build` | Type-checks, then builds the production site into `dist/` |
| `npm run preview` | Serves the built `dist/` locally |
| `npm run typecheck` | Type-checks without building |
| `npm run check:functions` | Type-checks every Edge Function (downloads Deno through npx) |

## Environment variables

Set in `.env.local` (copied from `.env.example`). Never commit it; `.gitignore` keeps every `.env` file out except `.env.example`.

| Variable | Meaning |
| --- | --- |
| `VITE_SUPABASE_URL` | Your Supabase project's URL. Needed to run the app. |
| `VITE_SUPABASE_ANON_KEY` | Your Supabase project's public (anon) key. Needed to run the app. |
| `VITE_SITE_URL` | The production address that sign-up and password-reset emails link to. Not needed locally. |
| `SUPABASE_SERVICE_ROLE_KEY` | Admin key, used only by the Playwright tests and `scripts/` to create and remove test data. Never give it a `VITE_` prefix. |
| `SPOTIFY_CLIENT_ID` | Spotify app ID. A Supabase secret for the Spotify functions; only needed locally to run the functions yourself. |
| `SPOTIFY_CLIENT_SECRET` | Spotify app secret. Same as above. |
| `GROQ_API_KEY` | Groq API key. A Supabase secret, read by `beatie` and `song-vibes`. |

Optional Supabase secrets that choose the AI models (defaults in `supabase/functions/_shared/config.ts`):

| Secret | Meaning |
| --- | --- |
| `GROQ_MODEL` | Beatie's main model. |
| `GROQ_FALLBACK_MODEL` | Beatie's backup model when the main one is busy. |
| `VIBES_GROQ_MODEL` | The model that labels songs' mood and energy for the daily check-in. |

## Tests

### End-to-end (Playwright)

```bash
npx playwright install chromium   # once, downloads the test browser
npm run dev                       # NOT needed: the tests start their own server
npx playwright test               # the full suite, desktop and phone
npx playwright test e2e/feed.spec.ts --project=mobile   # one file, phone only
```

- The tests run against the Supabase project in `.env.local`, so `.env.local` must also have `SUPABASE_SERVICE_ROLE_KEY`. They create throwaway test accounts and delete them afterwards.
- The test runner starts its own dev server on port 5173, so stop any `npm run dev` first; the password tests need that port.
- Tests run one at a time (`workers: 1`) because they share one database. Run one suite at a time.
- **Spotify is always mocked in tests.** Every test imports `test` from `e2e/fixtures.ts`, which answers the Spotify Edge Functions with an empty "nothing new" reply, so no test can reach the real Spotify or use its quota. A test that needs a particular Spotify answer adds its own `page.route` on top. `e2e/spotify.spec.ts`, and a check in `playwright.config.ts` that runs before anything starts, both fail if a test file skips the mock. There is no mock for the running app itself: `npm run dev` uses the deployed functions.

### Edge Functions (Deno)

```bash
npm run test:functions   # Spotify, lyrics and genre functions against fake services
npm run test:beatie      # Beatie against a fake Groq and database
npm run test:logs        # the log line format
```

These make no real network calls, need no keys, and download Deno through npx on first use.

## Backend (Supabase)

- **Database:** apply `supabase/migrations` in order with the Supabase CLI (`supabase link`, then `supabase db push`). Each file explains what it changes.
- **Edge Functions:** `supabase functions deploy <name>` for each folder in `supabase/functions` (`song-vibes` with `--no-verify-jwt`, because the scheduled job calls it with its own secret). See `supabase/functions/README.md`.
- **Secrets:** `supabase secrets set SPOTIFY_CLIENT_ID=... SPOTIFY_CLIENT_SECRET=... GROQ_API_KEY=...`, plus the optional model secrets above.
- **Scheduled jobs:** migration 0048 schedules `song-vibes-label` (every 10 minutes, labels songs for the mood check-in); 0054 schedules a daily clean-up of its run log.

## Design tokens

Colours, type and spacing live in `src/styles/index.css` under `@theme` (Tailwind v4 is CSS-first, so there is no `tailwind.config.js`). Change them there, nowhere else.

## Docs

- `docs/design-system.md` — colours, typography, spacing, component rules
- `docs/feature-map.md` — every feature and how it behaves
- `docs/data-model.md` — the database tables and the decisions behind them
- `docs/api-integrations.md` — Spotify, Groq, lrclib and email setup notes
- `docs/team-workstreams.md` — who built what
- `docs/roadmap.md` — the original plan and dates
- `TASKS.md` — the project checklist

## Team

Abrar · Ghadah · Saja · Retaj · Fatimah · Aseel (blue) · Aseel (red) — see `docs/team-workstreams.md` for who built what.
