@AGENTS.md

# Hembrain — notes for Claude

Family app for **Guillaume** (dad, admin), **Jenny** (mom) and **Charlie** (baby/toddler, no account).
Where it is going: `VISION.md` (the family's long-term, agent-readable memory) — read it before proposing features;
next steps in `ROADMAP.md`.
Next.js 16 + Supabase. All data lives in Supabase Postgres; every table is scoped by `family_id` and
protected by RLS (`private.my_family_id()`, in a schema the API does not expose).

Supabase project: **Caramalli Familly brain** (`jvzwbguwoafayxmdirnj`, in Jenny's org, eu-west-1). Migrations 0001–0028 are applied (0029–0030 = partner notifications, see `docs/notifications.md`; 0031 = events about several people; 0032 = watchlist, to apply; 0033 = super admin signup push + weekly report, applied; 0034 = travel journal, 0035 = kid off preschool until a date, 0036 = people and memories, applied; 0037 = share portfolio, to apply; 0038 = family tree, applied; 0039 = link a contact to the family tree, applied; 0040 = photos of the family tree, applied; 0041 = files of the tree's photos, applied; 0042 = translations of the family tree, to apply). Sign-up is open (multi-family); joining a family needs an invite code (`invites.code`, link `/signup?invite=…`), see `handle_new_user()` in `0004_dashboard_users_join_invited_family.sql` (accounts created from the Supabase dashboard have no metadata and join the family that invited their email). A user's family = `profiles.family_id`.

## Adding things for the family

Preferred: the **Hembrain connector** (`/api/mcp` + bearer header, tools in `src/lib/mcp/tools.ts`) for
the calendar, lists, purchases, recipes, notes and papers (event times are passed as local Stockholm time, see `src/lib/mcp/time.ts`).
Setup and routing prompt: `docs/claude-setup.md`.

Fallback, for maintenance only (full admin access — avoid for day-to-day use): raw SQL via the Supabase connector.

When you run SQL with the Supabase connector you are **not** a signed-in user, so `auth.uid()` is null:
always set `family_id` explicitly and look people up by name.

```sql
-- Family id and people
select id, name from families;
select id, name, profile_id from members;          -- Guillaume, Jenny, Charlie

-- "Jenny picks up Charlie at the förskola on Thursday 16:00"
insert into events (family_id, title, starts_at, ends_at, location, responsible_member_id, for_member_id)
select f.id, 'Pick up Charlie', '2026-10-01 16:00 Europe/Stockholm', '2026-10-01 16:30 Europe/Stockholm',
       'Förskolan …',
       (select id from members where name ilike 'jenny%'),
       (select id from members where name ilike 'charlie%')
from families f limit 1;

-- Add to the shopping list
insert into list_items (family_id, list_id, title, quantity)
select l.family_id, l.id, 'Toothpaste', '1' from lists l where l.kind = 'grocery' order by position limit 1;

-- Log a purchase made outside the list (feeds the restock prediction)
insert into purchases (family_id, item_name, source) select id, 'Toothpaste', 'manual' from families limit 1;

-- What's probably running out
select item_name, next_due_on, avg_interval_days from restock_suggestions order by next_due_on;

-- Family facts to read before answering (pickup rules, addresses, allergies…)
select title, body from notes order by pinned desc, updated_at desc;
```

Rules of thumb:
- Times are Europe/Stockholm unless told otherwise; store as `timestamptz`.
- Check `notes` for context (e.g. the kindergarten address) before inventing a location.
- Don't delete rows unless explicitly asked.

## Schema (see `supabase/migrations/`)

- Three levels: member, family admin (`profiles.role`), and Hembrain super admin (`super_admins`, Guillaume only; granted by SQL, no API write policy). Super admins open `/stats`, fed by `hembrain_stats()`, which returns counts and dates across families, never their content.
- `families`, `profiles` (one per account, `role` admin/member), `members` (everyone, incl. Charlie), `invites` (secret `code`, `expires_at`, single use)
- `events` — calendar; `responsible_member_id` = who does it, `for_member_ids` = who it's about (several, empty = everyone; `for_member_id` = the first one, kept in step by a trigger so drop-offs / pick-ups and older writers still work; read with `forIds()` / `involves()` in `src/lib/events.ts`). The form has one title field: a plain title, or a sentence Hem turns into the form (the dots next to it); `recurrence` (daily/weekdays/weekly/biweekly/monthly) + `recurrence_until`, expanded in `src/lib/recurrence.ts` / `src/lib/events.ts`; `skip_dates` = occurrences removed or changed on their own (a changed one becomes a separate one-off event); `care` = `dropoff`/`pickup` of a child (Kids tab, `src/lib/care.ts`; stored title stays English, e.g. "Pick-up Charlie", and is translated on display). All-day events include their end date.
- `members` also hold kids' usual `dropoff_time`, `pickup_time`, `care_place`, `care_days` (ISO weekdays), and their
  `clothing_size` / `shoe_size` (+ `sizes_updated_on`)
- Kid tab = tiles (`/kids`, kid picked in `KidProvider`, `src/components/kid-context.tsx`): Preschool (`/kids/preschool`, the
  drop-off / pick-up planner), Sleep, Wardrobe, Food, plus the family's own list/note tiles (`kid_boards` / `kid_items`,
  rendered by `BoardView` from `private-space.tsx`). `kid_sleep` = naps and nights (`ends_at` null = asleep now, `wakings`
  counted), summed per day in `src/lib/sleep.ts` (a night belongs to the evening it started); `kid_clothes` = has / need /
  outgrown by category, season essentials in `src/lib/wardrobe.ts`; Food = the kid's rows in `meals` (their own + family
  ones) with `meals.reaction` (loved/ok/refused). Connector: `get_kid_sleep` / `log_sleep`, `get_wardrobe` /
  `update_wardrobe`, `get_meals` with `who`, `log_meal` with `reaction`. Bedtime / meal advice: the family's Claude through the connector, or
  in the app a little conversation with Hem (`AskHem` in `src/components/ask-hem.tsx`: Hem's line with its avatar, which you tap
  to ask the usual question (it then shows in your words; no chip, no text field before), a "writing" bubble whose dots bounce (at least ~1.2 s; also before the opening line on a fresh visit), then every line typed out letter by letter (`Typed`), then a follow-up chip and "Or tell me…", the day's
  answers kept in localStorage). `/api/ai/ask` (topics bedtime, nap, kid_food, dinner, today = "What's up today?" at the top of Home, which
  has no greeting when AI is on, tomorrow after 17:00; and one per page, at the top under its header: `PageHem`
  (`src/components/page-hem.tsx`) holds each page's opening line and question, folded to the last answer on a later visit) runs the same connector tools in-process with `callTool` (`src/lib/mcp/call-tool.ts`); `today`, `dinner`, `week`, `preschool` and `todo` get
  facts worked out in `src/lib/hem-brief.ts` (unconfirmed drop-offs / pick-ups, to-dos, anniversaries as dates to remember,
  paper deadlines; dinner = recent meals + recipes, not purchases), then the metered in-app model, prompted to speak as Hem
  in the first person (a spoken headline + 2–3 short reasons). Below the suggested reply, "Or tell me…" takes a typed message
  (the keyboard's mic dictates; 300 chars, sent with the last 2 exchanges, kept to the card's subject, at most `DAILY_MESSAGES` = 6
  per topic, account and day → HTTP 429); without an AI key they fall back to a hint (Home: hidden).
- `care_availability` — per kid/day/`kind`/parent: `available` true ("I can") or false ("I can't"), no row = hasn't said. The one who goes confirms ("I'm going") = the care event's `responsible_member_id` (`src/components/care-slot.tsx`)
- `push_subscriptions` — one row per device with reminders on (own rows only)
- `activity` — queue of changes to `events` / `list_items` / `care_availability` (service role only), filled by triggers and sent to the other
  parent by `/api/cron/notify` (pg_cron every minute) when they concern them, in Hem's voice (title "Hem", templated sentence); rules in `src/lib/partner-notify.ts`, grid in
  `docs/notifications.md`. `events.updated_by` = who last changed it: the connector must set it on every event write.
  `activity` also carries `signups` rows (0033, trigger on `auth.users`: a non-super-admin account's first sign-in), which
  `sendDueNotifications` hands to `sendSignupAlerts` (`src/lib/admin-notify.ts`): a push to the super admins only.
- Sunday usage email to the super admins: `/api/cron/usage-report` (Vercel Cron, Sundays 07:00 UTC), numbers from
  `hembrain_weekly_report()` (service role only; counts and dates, never content), built in `src/lib/usage-report.ts`, sent
  through Resend from `REPORT_FROM` (default `Hembrain <hembrain@hembrain.com>`).
- 3D: only the calendar's week (and its copy on the landing page, plus the opt-in Bangkok page). The other scenes (living house on Home, expense balance, pantry jars, papers plate, sleep dial, wardrobe plate, 3D gift box, travels globe) were removed in 2026-11 because they made pages slow to open on phones: don't add a 3D scene to another page. Built on `src/lib/three-kit.ts` (`createStage`: ACES, soft sun shadows, optional GTAO, pop-in, taps, label projection, pause off screen; props `person` / `tree` / `house` / `plate`) and mounted by `Scene3D` (`src/components/scene-3d.tsx`, rebuilds on a data signature, pins HTML labels, nothing without WebGL), always via `next/dynamic`. Rule: 3D shows, 2D acts — never the only way to edit. Performance: a stage draws every frame only while something moves (pop-in, a tap, `stage.wake()`), then at 20 fps, then not at all after 20 s untouched; phones (coarse pointer) get no GTAO, a 1024 shadow map and DPR ≤ 1.5; `Scene3D` builds once the `sig` has settled (150 ms) and the calendar mounts it only once its data has arrived. `src/app/(app)/loading.tsx` = Hem's dots between tabs (also what lets Next prefetch the dynamic routes). The look: a diorama on a floating round `plate`, filmed by `diorama()` (looking down ~50°, push-in as it builds, slow sway on a 10 s loop), things standing on white rounded `tile`s with an orange rim for what needs attention, names as `glass` pills; palette royal blue / teal / green, orange only for attention, people in their own colours. Title → scene kind in `src/lib/act-kind.ts` (no three.js). The landing page's Calendar tile shows the 3D week for the made-up family (`src/app/welcome/week-3d.tsx`, demo data, `WeekStrip` without WebGL). Hem's dots are shaded spheres in CSS. Kitchen → Purchases lists what is bought regularly, soonest due first (`Pantry`, `src/components/pantry.tsx`): intervals from `stockOf()` (`src/lib/restock.ts`: same-day purchases count once, median gap) rather than the `restock_suggestions` view; tap a row → how often, when next, + shopping list.
- Calendar = two views. **Week** (default) = the next 7 days from the chosen day (today by default, not Monday–Sunday): the 3D week on top (`Stage` inline in a card, days built by `buildWeek()` in `src/lib/week-days.ts` from the page's own data and person filter; tapping a day zooms on it and brings its card to the top of the list, right under the 3D), the list below to read and edit, ⤢ = full screen 9:16 (`WeekDiorama`, `src/components/week-diorama.tsx`, scene in `src/lib/week-scene.ts`, three.js loaded with the page via `next/dynamic`; no WebGL → the old initials strip). **Month** = tap the period label ("Next 7 days" / the month name) to switch. No agenda view. The 3D is read-only. A round plate: the house in the middle, the days as the steps of a gentle spiral staircase around it (ring slices, today the highest step with an orange collar, front right, then counter-clockwise and a step lower each day: tomorrow on its right, labelled "Tomorrow →"; an opening with trees straight in front between the last day and today, no arrows), a road with cars round the edge; tapping a day zooms on it (again, or elsewhere: back out). Each activity (at most 3 a day, usually 1 and then it fills the plot; care events left out) is a little scene guessed from its title in en/fr/sv by `actKind()` (`src/lib/week-vignettes.ts`: meal, drinks / afterwork, sport, swim, racket, health, party, family visit, travel, show, lesson, work, cleaning, shopping, outing, repair), its people = who does it + who it's about in their colours (a meal is always a full table of four: them on the far side, grey guests on the other seats); a title nobody recognises yet gets a question mark (add a regex and a scene when one shows up). Green flag = due to-dos, orange beacon = a drop-off / pick-up on a care day nobody has taken (same rule as Hem's brief). Frosted card: activities / to confirm / to-dos.
- `lists` (`kind` grocery → Kitchen, todo → Calendar → To-do, and open to-dos with a `due_date` also show on their day in the calendar and on Today, late ones on today (`src/components/todo-row.tsx`); both rendered by `src/components/lists-view.tsx`) and `list_items` (`category` = aisle id from `src/lib/categories.ts`)
- `purchases` — auto-filled by a trigger when a grocery item is checked off (skipped if the item was logged <10 min ago); `source` list/manual/receipt, `store`, `price`
- `restock_suggestions` — view: average interval between purchases → `next_due_on` (needs ≥2 purchases)
- `recipes` — `ingredients text[]`, `tags text[]`, `favorite`, `kid_friendly`
- `meals` — what we ate: `eaten_on`, `slot` (breakfast/lunch/dinner/snack), `title`, optional `recipe_id`, `food_groups` (ids in `src/lib/meals.ts`, for balance), `place` (home/out/takeaway), `member_ids` (empty = everyone). Meals tab → "What we ate", filtered All / with the kids (no `member_ids` or a kid in them) / parents only; connector `log_meal` / `get_meals`, `dinner_ideas` returns last week's meals, `plan_groceries` gives Claude the habits + what runs out to plan the shopping (no in-app prediction on purpose)
- `notes` — the family brain (household facts: codes, addresses, rules)
- `people` / `memories` (0036) — the memory of the people around the family (Brain → People, `src/components/people-panel.tsx`,
  shared helpers in `src/lib/people.ts`). `people` = friends, relatives, their children: `name` (unique per family, case-insensitive),
  `relation` (free text, in the family's words), `circle` (relative/friend/child/other), `parent_ids` (other people, for a
  friend's child), `language` (to write to them in), `notes`. The family's own members stay in `members`. `memories` = one
  sentence each, `kind` like/dislike/gift_idea/gift_given/size/allergy/fact/moment, about `person_ids` and / or `member_ids`,
  optional `happened_on`. A person's page shows their yearly dates: occasions linked through `occasions.person_ids`, or
  naming them as a whole word (`occasionsOf`; older occasions are not linked). Mostly filled by talking: connector `remember`
  (unknown names become people), `recall` (searches memories, people, notes and dates, accents ignored), `get_person`
  (everything about someone, before a gift idea or a message), `set_person`, `update_memory`. Names resolve with `findPerson`
  (exact, then a whole word, then a unique prefix); several matches → the tool asks rather than guesses.
  `people.tree_person_id` (0039) = the same person in the family tree; names only known there create no contact (`namesakes`,
  the tools answer `saved: false` with candidates). `delete_person` previews, then deletes on `confirm`, never the tree.
- `tree_people` / `tree_parents` / `tree_unions` / `tree_stories` (0038) — the **family tree** (Home → Family tree, `/tree`,
  `src/components/family-tree.tsx` + `tree-person.tsx`). Separate from `people` on purpose (namesakes, no gifts), with an
  optional link (0039); the family's own members link through `member_id`. `last_name` = at birth, `married_name` apart. Dates are text (domain
  `tree_date`): `1932`, `1932-05-14`, `~1932` about, `<` before, `>` after. A person with no name = an unknown parent tying
  siblings together, replaced for all of them when a real parent is linked. All logic is in `src/lib/family-tree.ts`, shared by
  app and connector: change a copy (`linkParent`, `linkSiblings`, `mergePeople`…), then `saveTree(diffTree(before, after))`;
  also kinship words, `questions()` (what is left to ask) and `oddities()`. **Direct line** = `src/lib/family-line.ts`
  (never stored): `directLine()` gives places with Sosa numbers (root 1, father 2n, mother 2n + 1), birth links only
  unless asked, empty places included, loops cut; `interviewQuestions()` = at most 5 people to ask someone about, on their
  and their partner's line. The drawing (`src/lib/tree-layout.ts`, packed row by row) starts from one person, a kid by
  default, in two views: **direct line** (default: empty places to tap, an ancestor's brothers and sisters folded behind a
  counter) and **the whole family** (everyone related; "+n" = relatives not drawn). It opens on the
  whole drawing (faces and first names; names and years once zoomed past `FAR`). Colours = `branchesOf()`: one per grandparent of
  the kid (`--branch-0…3`, father's side cool, mother's warm), the same whoever is in the middle; chips above jump to each
  grandparent. A person's sheet: portrait, photos, stories (folded to a title, one line, who tells it and when, in the order of a life, `src/lib/tree-stories.ts`; the others in a story show as faces), then a timeline of their own dates. Portraits in the private
  `tree` bucket at `<family_id>/<person_id>/`. Connector: `get_family_tree` (`line` / `root` / `side` / `through` = the
  direct line, `interviewee` = whose questions), `update_family_tree` (one interview answer = one
  call, refused as a whole when a name is ambiguous), `fix_family_tree` (merge, unlink, remove, stories).
- `tree_photos` (0040, 0041) — the tree's album: one row per photo or scanned document (`kind`, `title`, `caption`, `taken` as a
  `tree_date`, `place`, `source`), `person_ids` = everyone in it (empty = "Who is it?") and `story_ids` = the stories it
  illustrates, so it shows on each of their pages, under the story and in the Photos tab. Both are plain arrays: removing a person or
  a story never removes the photo. `tree_photo_files` = its images, one row per page (`position`); **no row = waiting for its image**
  (listed first in the Photos tab, "Add the image"). `camera_at` = when the camera took the picture (EXIF), never the scene's
  date: these are photos of old prints. Files in the private `tree` bucket at `<family_id>/photos/<photo_id>/<file_id>/`:
  `original.<ext>` untouched (HEIC included, 25 MB, keeps its GPS), `screen.jpg` (2400 px), `thumb.jpg` (480 px); photos from before 0041 have
  `photos/<id>.jpg` / `<id>-s.jpg` and no original: always read the paths from the row. The phone draws the copies and sends straight to
  storage (`useAlbum` in `src/components/use-album.ts`, `src/lib/shrink-photo.ts`; `heic-to` is fetched only by browsers that
  can't read HEIC). Links are signed for 10 minutes and renewed while looked at (`useSigned`). UI: `tree-photos.tsx`,
  full screen and the portrait's circle in `photo-viewer.tsx`; portraits stay a separate 800 px file in `tree_people.photo_path`.
  Connector: `add_tree_photo` (one entry per photo, or per document with `pages`) / `get_tree_photos` (`waiting`) /
  `update_tree_photo` (`new_link`, `portrait`, stories) / `delete_tree_photo` (preview, then `confirm`). Claude sends files only
  to connectors of its directory, never to a personal one, so the answer carries a secret address (`upload_key`, its expiry
  in the first 8 hex digits, 24 h) that Claude PUTs the file to when its sandbox may reach the app: `/api/tree-photo/<key>?page=N&of=M`
  (4.4 MB, no HEIC, a page sent twice counts once; `receivePhoto` in `src/lib/tree-photos.ts`). Otherwise the user opens
  `/tree?photo=<id>`, signed in, and adds the image there (`/login?next=…` brings them back).
- `tree_translations` (0042) — the tree's stories, photo captions and notes in the reader's language (`profiles.locale`), beside the
  original, which is never replaced: one row per item and language, `source_hash` = the text it was made from (another hash =
  made again), `fields` null = already in that language; a trigger removes them with their item. Only what is on screen is
  translated, once for the family, by `/api/ai/translate` (metered, feature `translate`; reads the texts under RLS, never from
  the request). Fields and hash in `src/lib/tree-translate.ts`, `useTranslations` / `SeeOriginal` in
  `src/components/use-translations.tsx`: show `tr.story(s)` / `tr.photo(p)` / `tr.person(p)`, but edit and save the raw row.
- `private_boards` / `private_items` — each account's private space (top of the Me tab, `src/components/private-space.tsx`): tiles that are a
  list, a note or gift ideas (`private_items.person` / `occasion`, grouped by person; tiles show no content preview), RLS on `profile_id = auth.uid()` so nobody else sees them, not even the admin. Not exposed through the
  connector on purpose (it uses the service role and speaks for the whole family).
- `work_people` / `work_projects` / `work_meetings` / `work_items` — the private **Work** space (`/work`, opened from a `work`
  tile): people at work (`role` boss/peer/team/other), projects (`person_ids`), recurring meetings (`weekday`, `person_ids` =
  attendees) and items (`kind` todo/give/discuss, `status` open → waiting (handed over) → done, optional person/project/meeting).
  A person's page = their items + items on their projects; a meeting's agenda = its own (collective) items first, then each attendee's give/discuss items under their name, for its
  attendees (`src/lib/work.ts`); `not_before` keeps an item off agendas until then ("for next week's meeting"), done items
  stay visible `HISTORY_DAYS` (60) for recaps, people and projects carry `notes` (who owns what) for routing. `priority` puts an item first everywhere; the Me tab of /work = priorities, my own to-dos (`kind` todo), unsorted, waiting on others, and the tab switches (`profiles.work_hidden_tabs` hides People / Projects / Meetings, data kept). Delete a person / project / meeting from the bottom of its sheet (items stay, unsorted). Owner-only RLS like `private_boards`. The one private part the connector reaches
  (`get_work` / `add_work_items` / `update_work_item` / `set_work_entry`), always filtered by the token owner's `profile_id`
  and refused for the legacy family token.
- `portfolio_transactions` / `portfolio_prices` (0037) — the private **Portfolio** space (`/portfolio`, opened from a
  `portfolio` tile in Me): buy / sell / dividend / deposit / withdrawal / fee, `amount` = cash moved in SEK, always positive
  (buy = paid with courtage, sell = received after it), `price` in the share's own `currency`; prices = one quote per
  `symbol` and day with `fx` to SEK. Holdings, average cost (genomsnittsmetoden), realised gains, dividends and the value
  over time are computed in `src/lib/portfolio.ts`, never stored. Tabs Holdings / Evolution / Transactions; a tile shows
  no amount. Owner-only RLS like work; connector `get_portfolio` / `add_transactions` (also a broker export such as
  Avanza's CSV, duplicates skipped) / `update_prices` (Claude looks the closes up on the web) / `update_transaction`,
  filtered by the token owner's `profile_id`. No broker API: Avanza has no official one.
- `digests` — the weekly news email (`docs/weekly-digest.md`): a Claude Code routine writes a draft every Sunday from the
  week's merged PRs (`subject` / `body` / `nudge` as `{en, fr, sv}` jsonb, light markdown rendered by `src/lib/digest-format.ts`),
  a super admin reads, edits, tests and sends it in Hembrain admin → News (`/stats/digest`, `/api/digest/send`, Resend batch
  API in `src/lib/digest.ts`, `RESEND_API_KEY`). Recipients = `digest_recipients()` (super admins only): every account without
  `profiles.digest_opt_out`, `inactive` = family quiet for 14 days → gets `nudge`. Opt out in Personal settings or through the
  signed link in the email (`/unsubscribe`, public; one-click `List-Unsubscribe` posts to `/api/digest/unsubscribe`).
- `feedback` — ideas / bugs sent from Settings → Give feedback (own rows only); super admins read them through
  `hembrain_feedback()` and set `status` (new/planned/done/declined) in Hembrain admin → Feedback (`/stats/feedback`).
- `ai_budgets` (per family `plan` free/paid + `monthly_limit_usd`, no row = free at `FREE_MONTHLY_LIMIT_USD` = $1,
  `src/lib/ai-budget.ts`; only super admins write it) and `ai_usage` (one row per in-app Claude call with tokens and
  `cost_usd`, written with the service role by `extract()` in `src/lib/ai.ts`, which refuses a call once the month's
  spend reaches the cap → HTTP 402). Admin view: `/stats/ai` via `hembrain_ai_usage()`. The connector costs nothing here.
- `visited_countries` — Travels: one row per member and country (ISO alpha-2, `first_year`, `note`), names translated with
  `Intl.DisplayNames` and pasted lists in any language matched by `parseCountries` (`src/lib/countries.ts`). Map outlines are
  pre-projected in `src/lib/world-map.json` (built by `scripts/gen-world-map.mjs`, no map library), drawn by `WorldMap`:
  each person's colour, ink (`--foreground`, white in dark mode) where both parents went, a kid with a parent keeps the parent's colour. Tile on Home, page `/travels`; connector `get_travels` / `add_countries`.
- Country page (`/travels/country/[code]`, opened from the Travels list: a country row → "Journal & guide", and a tile for each country that has a guide): header with who has been, then **Journal** (every country; `journal_entries`, 0034, family RLS = stays with arrival → departure, and day notes, `TravelJournal` in `src/components/travel-journal.tsx`; connector `add_journal` / `update_journal_stay` / `update_journal_entry` (correct or remove a stay or day note) / `get_journal`), and for countries with a guide **Guide** (folds: the country in cards, words, one fold per city) and **Play** (XP, levels, badges, quests, quiz; progress in localStorage per account and country, no table yet). A journal entry also puts the trip on the timeline (`planTrip` in `src/lib/trips.ts`: no trip covering that month → one is added for the whole family, a trip that ended last month is extended; same in the connector), and the timeline shows "N days written · N stays" under the trip. Countries ticked on the map with no trip are listed at the top of the timeline ("not on the timeline yet", tap to date them), and "+ Countries" has an optional month that also creates the trip. Guides live in `src/lib/guides/` (type and `GUIDES` registry in `index.ts`, Thailand with Bangkok and Phuket in `thailand.ts`, en + fr, hand-written, prices indicative): to add a country, write a content file and add one line to `GUIDES`. Bangkok's fold also opens **Bangkok in 3D, 1767 → today** (`/travels/country/TH/bangkok`, full screen): a schematic city growing with a timeline (landmarks, canals, roads, rails, BTS, motorways, towers) and one card per historical event, en + fr; engine `src/lib/bangkok-3d.ts` (`mountBangkok`, draws into the markup of `src/components/bangkok-3d.tsx`, three.js loaded with `next/dynamic` on that page only; colour management is switched off while it runs, the look was tuned without it). Read-only; geometry and scale are not real, populations are orders of magnitude.
- `trips` — Travels timeline (`/travels/timeline`, from Travels, filtered on me by default but family-visible):
  `country`, `start_month` / `end_month` (first of the month; no start = year unknown), `lived`, `note`, `member_ids` (who went).
  A trigger (`private.trip_ticks_country`) ticks the country in `visited_countries` for everyone who went and keeps
  `first_year` to the earliest trip; deleting a trip leaves the tick. Connector `add_trips`; `get_travels` returns the trips too.
- `papers` — contracts, insurance, receipts kept for the warranty, IDs (Me → Papers, `/papers`): `category` (ids in
  `src/lib/papers.ts`), `provider`, `member_ids` (who it covers, empty = household), `amount` + `period`, `renews_on` +
  `notice_days` (last day to cancel, rolled forward by period in `nextRenewal()`; monthly contracts get no deadlines),
  `expires_on`, `warranty_until`, `summary`, `details` (jsonb of key terms), `ended`. `profile_id` null = the family's,
  set = private to that account (RLS). The document goes to the private `papers` storage bucket at
  `<family_id>/<paper_id>/<file>` (storage policies check the paper row is visible), read through signed URLs.
  Deadlines in the next 30 days show on Home (private ones unnamed) and in the evening push 30/7/1 days ahead.
  In-app "photo or PDF" reading = `/api/ai/paper` (Haiku, metered). Connector: `get_papers` (with `review` for the yearly
  review), `add_paper`, `update_paper`; files can't go through the connector.
- Locked tiles: `private_boards.locked` + a per-account code (4–8 digits) hashed in `private.pins`, only reached through
  `private_pin_status/set/check/clear()` (5 wrong → 5 min wait). `src/components/pin-lock.tsx`: `usePin`, `PinGate`,
  `PinSheet`; unlocked state is in memory and relocks after a minute in the background. Private papers are always behind
  the code when one is set. A curtain for a shared phone, not encryption: RLS already hides these rows from other accounts.
- `expenses` — shared expenses, a small Tricount (Home → Expenses, `/expenses`): `paid_by` a member, `split_among` (the
  adults by default; kids never pay), `shares` = `{member_id: weight}` for an uneven split (null = equal), `settlement` = a
  payback (payer gives the amount to the one person in `split_among`, same arithmetic). The family's usual split
  (`expense_settings.shares`, empty = 50/50, editable by both parents) is copied onto each new expense; opening one
  offers 50/50, the usual split, or Other (amounts by hand). Parts and the fewest transfers in `parts` / `settleUp`
  (`src/lib/expenses.ts`, in cents, per currency). Connector `add_expense` (usual split by default, `shares` by name) /
  `get_expenses`.
- `watchlist` — Films & series recommended to the family (Home tile, `/watch`): `kind` film/series, `title`, `recommended_by` and `platform` (free text), `notes`, `status` to_watch → watched (`watched_on`). Added one by one in the app, family-wide RLS; not in the connector yet.
- `gifts` — little gifts between accounts (emoji + note), private to sender/recipient, unwrapped in `GiftInbox`; one at a time per sender → recipient (unique index on wrapped ones): `SendGift` shows the wrapped one as waiting (take it back) and `send_gift` refuses a second
- `profiles.locale` — app language per account (en/fr/sv)
- `occasions` — dates celebrated every year (weddings attended, friends' / relatives' birthdays): `date` = original day,
  `member_ids` = who it concerns (gets the reminder), `ended` = kept but no longer celebrated (e.g. divorced),
  `ours` = one of the family's own dates. Deliberately **not** in `events`: only `ours` and members' `birthdate`
  are shown in the calendar (`familyDates` in `src/lib/occasions.ts`); the rest live in Brain → Dates and in the
  evening reminder. Connector: `get_occasions` / `add_occasion`.
  Family members' own birthdays are `members.birthdate` (asked at sign-up via `handle_new_user`, then Profile, Family settings, kid ⚙️; connector `set_birthdate`), turned
  into occasions by `familyBirthdays()`: calendar, Brain → Dates, `get_occasions`, and the evening reminder to everyone but the person.

## Dev

- `npm run dev`, `npm run lint`, `npm run build`, `npm test` (`tests/`: the connector's real tools on an in-memory
  Supabase, `tests/fake-supabase.ts`, with a made-up family; no network, no real data)
- Env: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (see `.env.example`)
- Pages under `src/app/(app)` are client components talking to Supabase directly (RLS is the security
  boundary). New tables need RLS + a `family all` policy like the existing ones.
- Claude connector (mcp-handler + MCP SDK v2): `src/app/api/mcp/[...path]/route.ts` (personal link; catch-all so clients that append `/mcp` or `/sse` still work) and
  `src/app/api/mcp/route.ts` (key in a header, any common form: `keysFrom` in `src/lib/mcp/request-key.ts`; Meta Muse uses this). Tokens live hashed in `connector_tokens` (created in Profile →
  Me → Reminders & AI; ChatGPT uses the same link via Developer mode); `src/lib/mcp/context.ts` resolves token → family + speaker into an AsyncLocalStorage.
  It uses the service-role client (`src/lib/supabase/admin.ts`, bypasses RLS), so every query in
  `src/lib/mcp/tools.ts` must filter by `familyId()`. Server env: `SUPABASE_SERVICE_ROLE_KEY` (or
  `SUPABASE_SECRET_KEY`); legacy single-family `MCP_TOKEN` + `FAMILY_ID` still accepted.
- Schema changes: add a new numbered file in `supabase/migrations/`, never edit an applied one.
- Navigation: five tabs, one job each — Home (`/`: today at the top, then the family's shared tiles: to-do, shopping, meals, `/brain`, `/papers`, `/travels`), Calendar (`/calendar` + `/todo` for to-do lists, `CalendarSegments`),
  the kid (if any: tiles, see above), Kitchen (`/lists` = shopping lists only, `/meals`, `/recipes`, `/purchases`, see `KitchenHeader`), Me (`/me`: only what is private — private tiles, `/work`).
  Optional parts nobody has filled in yet show as dashed tiles (`HubTile empty`, private-space suggestions) with one line on what they are for, so they advertise the feature; they turn solid once there is data. Private suggestions are matched by kind (work, gifts) or by name in any language, never by the current locale's title only.
  Settings sit behind the avatar, top right (`/settings`): personal (`/profile`), Reminders & AI (`/connections`), family (`/admin`),
  give feedback (`/feedback`), invite a friend (shares `/signup`), sign out, and for super admins Hembrain admin (`/stats`, `/stats/feedback`, `/stats/ai`, `StatsHeader`).
  Screens use `PageHeader` (title left, one main action right, `Segments` under it). Settings live next to what
  they set (kid's routine and profile in the kid tab ⚙️, list rename/delete in the list's ⋯).
- UI text: wrap every string in `t("English text")` from `useFamily()`, then add French and Swedish in
  `src/lib/i18n/fr.ts` / `sv.ts`; `npm run i18n:check` lists what's missing. Format dates with `fmtDate` (`src/lib/dates.ts`).
- No `prompt()`/`confirm()`/`alert()`: deletions act at once and offer Undo (`useToast`), irreversible ones use `ConfirmButton`.
- Colour: people's colours on data about people (events, slots, badges); each module has its own hue
  (`src/lib/modules.ts`) used only to find your way — tab bar, `HubTile`s, `ModuleIcon` next to page titles.
  Buttons and text stay ink. Dark mode is night blue.
- Look: bold Geist titles, surfaces float on the page (`--lift` shadow, no outline), pill buttons, segmented
  controls as a pill on a soft track, floating rounded tab bar with coloured duotone icons (one highlight pill that slides to the tapped tab at once, `AppShell`),
  the page fading into the background beneath it. A person shows as a dot in their colour + name (`MemberBadge`).
- Icons: `lucide-react` line icons for the interface (tabs, buttons, section titles); emoji only for what
  people choose themselves (a kid's emoji, private tiles, gifts).
- Hem: the assistant's name in the app (Hembrain's personality, whatever model runs behind it: the family's Claude or
  ChatGPT through the connector today, an in-app API later). UI text says "Hem" where the assistant does or advises
  something ("Ask Hem…", "Hem reads it"), and "Claude" / "ChatGPT" only for the apps you connect. French is tu in the
  app, vous on the welcome page. Hem's face is the three dots: still next to what Hem guesses or advises (no ✨ sparkles),
  bouncing in a typing bubble while it works (the avatar itself stays still). The connector's instructions (`buildInstructions`) route "Hem, …" / "ask Hem" to it; name the
  connector "Hem" in Claude.
- Brand: the app icon (`src/app/icon.svg`, PNGs in `src/app/apple-icon.png` / `public/icon-*.png`, `favicon.ico`) is a house
  that is also a speech bubble with three dots (blue, pink, orange = the family, and Claude thinking), on night blue `#111722`.
  Same mark as the Home tab icon (`HemHome` in `src/lib/modules.ts`). The dots are the signature: `ThinkingDots`
  (`src/components/thinking-dots.tsx`) pulses them whenever the app reads or works something out.
  Pull-to-refresh (`src/components/pull-to-refresh.tsx`, installed app only: Safari has its own) shows them too, and
  remounts `<main>` (a new key in `AppShell`) so every screen reloads its data.
- Optional server env: `ANTHROPIC_API_KEY` or `GEMINI_API_KEY` (+ optional `GEMINI_MODEL`; Anthropic wins if both) for
  receipt scan, "type it" event entry and paper reading (`src/lib/ai.ts`, `extract()` takes neutral `AiPart`s, on the
  cheapest model, Haiku or Gemini Flash-Lite; add new models to `PRICES` or they are metered at a high price), and the "Ask Hem" buttons (bedtime, kid's food, tonight's dinner),
  `NEXT_PUBLIC_VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` (reminders, `src/lib/push.ts`) and `CRON_SECRET`
  (`/api/cron/reminders`, daily at 17:00 UTC, and `/api/cron/usage-report`, Sundays, via `vercel.json`). Features hide themselves when unset.
