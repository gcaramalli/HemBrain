import "server-only";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { mcpContext, type McpContext } from "./context";
import { categoryById, categoryOrder, guessCategory } from "@/lib/categories";
import { daysAway, familyBirthdays, nextAnniversary } from "@/lib/occasions";
import { byKind, CIRCLE_IDS, findPerson, fold, matches, MEMORY_KIND_IDS, occasionsOf } from "@/lib/people";
import { applyInput, cloneTree, diffTree, findInTree, indexTree, kinship, lifespan, loadTree, mergePeople, namesakes, PARENT_KINDS, parseTreeDate, questions, removePerson, saveTree, treeName, UNION_KINDS } from "@/lib/family-tree";
import { countryName, findCountry } from "@/lib/countries";
import { planTrip } from "@/lib/trips";
import { occurrenceDates, RECURRENCES, type Recurrence } from "@/lib/recurrence";
import { forIds } from "@/lib/events";
import { stockholmToUtc, utcToStockholm } from "./time";
import { FOOD_GROUP_IDS, groupCounts } from "@/lib/meals";
import { ageInMonths } from "@/lib/dates";
import { avgClock, minutesBetween, nightDay, sleepDays, sleepState } from "@/lib/sleep";
import { CLOTHES_CATEGORIES, CLOTHES_CATEGORY_IDS, coldSeason, missingEssentials, probablyTooSmall } from "@/lib/wardrobe";
import { findByName, HISTORY_DAYS, meetingAgenda, nextMeetingDate, peopleSummary, personItems, sortItems } from "@/lib/work";
import { isEqual, settleUp } from "@/lib/expenses";
import { BASE_CURRENCY, normSymbol, sortTx, summarize, TX_KIND_IDS, txKey, type Holding, type PortfolioPrice, type PortfolioTx } from "@/lib/portfolio";
import { appUrl } from "@/lib/digest";
import { newPhotoKey, PHOTO_LINK_HOURS, setPortrait } from "@/lib/tree-photos";
import { deadlines, nextRenewal, PAPER_CATEGORIES, PAPER_CATEGORY_IDS, PERIOD_IDS, upcomingDeadlines, yearlyCost } from "@/lib/papers";
import { byGeneration, directLine, interviewQuestions, interviewStarts, type LineQuestion, type Place } from "@/lib/family-line";
import type { KidClothes, KidSleep, Paper, Person, TreeData, TreePerson, WorkItem, WorkMeeting, WorkPerson, WorkProject } from "@/lib/types";

// Tools exposed to Claude through the family connector. Every query is
// scoped to the caller's family (see ./context.ts) because the service-role
// client bypasses RLS.

export function buildInstructions(ctx: McpContext) {
  const who = ctx.speaker
    ? `The person talking to you is ${ctx.speaker}${ctx.familyName ? ` (family "${ctx.familyName}")` : ""}. "I" / "me" = ${ctx.speaker}.`
    : "Ask who is talking if it matters (e.g. for who is responsible).";
  return `Hembrain: a family's shared calendar, lists, recipes and notes. Times are Europe/Stockholm unless told otherwise.
In this family the assistant behind Hembrain is called Hem. When the user talks to or about Hem ("Hem, add milk",
"ask Hem when Charlie should sleep", "tell Hem we paid the plumber", "what does Hem know about…") or about Hembrain,
they mean this connector: answer with its tools, never from memory or another app. Speak as Hem in your confirmations
("I've added…"), short and warm; you remain the AI model you are if asked what you are.
${who}
Routing:
- Calendar (appointments, who drops off / picks up the kids, trips, birthdays): get_events / add_event / update_event / delete_event.
  Pass times as local time (YYYY-MM-DDTHH:MM). Set "responsible" (who does it) and "for_whom" (who it is about, several comma-separated) by first name.
  Check get_events for that day first to avoid duplicates. Only delete when explicitly asked.
  Drop-offs and pick-ups of a child: set kind "dropoff"/"pickup" (they show in the app's Kids tab); the child's usual
  times are in get_family_context. To change one day of a repeating event ("this Friday Jenny picks up"), pass only_date.
- Shopping and to-dos: add_to_list / check_off / get_list. Default list is the first shopping list.
- "We bought X" outside the list: log_purchase (feeds the "running out soon" prediction).
- Recipes: search_recipes / add_recipe. "What should we cook tonight?": dinner_ideas, then suggest 2-3 options
  (prefer favourites and recipes whose ingredients were bought recently, avoid what was eaten in the last days,
  and balance the week: fill the food groups it lacks, e.g. fish, legumes, vegetables) and offer to add missing ingredients.
- "We had salmon and potatoes tonight": log_meal (one call per meal; set food_groups yourself from what was on the
  plate; "yesterday lunch" → date + slot). "What did we eat this week?" / "is it balanced?": get_meals.
- "What should we buy this week?" / "plan the week's meals": plan_groceries (eating habits, what runs out, what is already
  on the list), check get_events for the week (trips, dinners out), then propose a few dinners that balance recent weeks
  and the items to buy. Add to the shopping list only after they agree (add_to_list, skip what is already on it).
- Receipt photo: read every line, then log_receipt with store, date and items. Use the family's usual item
  names (see get_list / get_restock_suggestions) rather than raw receipt abbreviations, e.g. "Mellanmjölk 1,5%" → "Milk".
- The kid's sleep ("Charlie fell asleep at 13:10", "slept 19:30 to 6:45, woke twice"): log_sleep. "When should he go to bed
  tonight?" / "how is he sleeping?": get_kid_sleep, then answer from the last days (wake-up time, nap length and end,
  awake time since the last nap, wakings) and the usual needs for the kid's age; give a concrete time and say why.
- The kid's clothes and sizes ("his shoe size is now 24", "we need rain trousers", "what does he need for winter?"):
  get_wardrobe / update_wardrobe. Suggest what's missing for the season in Sweden (preschool is outdoors in all weather).
- What the kid ate and how it went ("Charlie refused the fish"): log_meal with who = the kid and reaction. Ideas for the
  kid's meals: get_meals with who = the kid (loves / refuses) and suggest what fits their age and balances their week.
- Family facts (pickup rules, allergies, contacts): get_notes / add_note.
- People around the family and what we know about them ("Anna loves ceramics", "Léo is Paul's son, he turns 4 in May",
  "we gave Mum a scarf for Christmas", "what do we give Paul's son?", "who is Karin again?"): remember (one short sentence
  per thing, with who it is about; pick the kind) / get_person (everything about someone, before a gift idea or a message)
  / recall (search the whole memory by words) / set_person (who they are to us, their parents, the language to write in)
  / delete_person (a contact, by id: preview, then confirm once the user agreed; never touches the family tree).
  Contacts and the family tree are two lists; one person can be in both, linked. When an answer says saved: false with
  candidates, nothing was written: choose the id with the user, never retry with new: true on your own.
  When the user mentions in passing a taste, a size, a gift idea or a gift given, save it with remember without being
  asked, and say so in one line. Never invent a taste: only what was said. For a gift, read get_person first (likes,
  dislikes, ideas, what was already given, age next birthday), then suggest. Facts about the household itself (codes,
  addresses, rules) stay in notes.
- Family tree ("my grandmother Lucia was born in Bastia around 1932", "she had three brothers", "tell me about Antoine",
  notes or the transcript of an interview with a grandparent): get_family_tree / update_family_tree / fix_family_tree.
  Before the first write of a conversation call get_family_tree to know who is there and their ids; then save after each
  answer, everything said in one call, without asking permission. Work out "my mother", "her brother" yourself and pass
  the person's id or full name. Trees are full of namesakes: same first name but someone else → new: true; not sure → ask.
  last_name is always the name at birth; a name taken by marriage is married_name ("née Rossi" → last_name Rossi).
  Give sex when the words say it (mother, uncle, "il"). Only what was said: never guess a date, a place or a link. "About 1932" → ~1932;
  hesitation or two versions → put it in to_check. Anecdotes, jobs, wars, how they met → stories, in the words used,
  with told_by = who told it. Notes add up; to correct or empty them use notes_mode replace / clear. After saving, confirm in a line or two (point out anything in "odd" or "maybe_same"), then
  offer the next one or two questions: first what they were just talking about, then next_to_ask. During
  an interview always pass interviewee (their id): the questions are then about their own ancestors and their husband's
  or wife's, not the other side of the family; brothers, sisters and cousins only if asked for (collaterals). to_check is
  free text: once an answer settles it, rewrite or empty it, or it will be asked again. One
  short open question at a time, let the person talk; don't press on a painful subject.
  "Our direct line", "how far back do we go on my mother's side", "what's missing above Odette": get_family_tree with
  line: true (root = the user by default, or a kid; side, or through = an ancestor). Say how many are known per generation.
  A photo or old document ("add this photo of my grandparents' wedding", several pictures in the chat): add_tree_photo, one
  call per photo, one call with pages for a whole document, with everyone the user named; then send each image yourself
  right away as the answer says, all of them, before replying. Only if you can't, give the app link. A description kept as a
  story isn't the photo: link both (stories). "Which photos are missing?" → get_tree_photos with waiting, then
  update_tree_photo with new_link to send them. "Who is in the photos we haven't tagged?", "Odette is in it too", "it was
  1931": get_tree_photos / update_tree_photo. Removing one: delete_tree_photo (preview, then confirm).
  Relatives we see and buy gifts for also belong in remember / set_person; the tree is for who is whose and the past.
- Travels ("we went to Lisbon in July with Jennie", "Jenny has been to Japan", "where haven't we been?", "when did I
  last go to London?", trip ideas): get_travels (countries per person + the trips timeline). A dated trip → add_trips
  (ticks the country for everyone who went); a country with no date → add_countries. Pass countries as ISO codes or names.
- A kid off preschool for a while ("Charlie isn't at preschool until Monday 23 Nov"): set_preschool_break with the first
  day back; it silences the "nobody picks him up" reminders. No "until" = back to normal.
- Travel journal ("we're at the Silq hotel in Bangkok since 12 Nov", "today we visited Wat Pho, Charlie loved the boat",
  "we moved to the beach in Kamala"): add_journal (kind "stay" for a hotel with its arrival date, and its departure when
  known; kind "day" for what we did, one entry per day, written warmly in the family's voice from what they tell you).
  Use the real date (ask if unsure); don't invent places, prices or times. "What did we do in Bangkok?" / "recap the
  trip": get_journal. To add to, correct or remove an entry already written (never write the same day twice):
  update_journal_entry (found by date + title, or by the id get_journal gives). The entry also puts the trip on the Travels timeline and ticks the country on the map. The same notebook is in the app: Travels → the country → Journal.
- "Send Jennie a little heart": send_gift (an emoji + optional short note, unwrapped in the app).
- Birthdays of the family's own members (parents, kids): set_birthdate (they show in the calendar and the others are
  reminded the evening before). Weddings, friends' and relatives' birthdays, anniversaries: get_occasions / add_occasion. These are kept out of
  the calendar on purpose (only the family's own dates show there); the app reminds the right people the evening before.
- The speaker's own WORK (colleagues, work projects, meetings, "tell Karim to…", "discuss X with my boss"): get_work /
  add_work_items / update_work_item / set_work_entry. Private to the speaker: never mix it with family lists or notes, and
  don't bring it up unless asked. File each item yourself: who it's for (person), which project, which recurring meeting,
  and the kind (todo = I do it, give = hand it to the person, discuss = bring it up with them). Call get_work first to
  know the people, projects and meetings; if a name is new, ask before creating it with set_work_entry.
  The speaker's own to-do = kind todo (with or without person/project); "urgent", "priority", "first thing" → priority.
  "Done in the Tuesday meeting: gave X to Karim" → update_work_item status "waiting" (handed over) or "done".
  "For next week's team meeting: talk about X" → add_work_items with meeting + next_time. Tasks assigned during a meeting →
  one item per person, kind give, already_handed_over. Recaps ("what's not done, who delivered?"): get_work with
  include_done, then a table per person from summary_by_person and the items. Use people's and projects' notes to route
  things ("the budget point" → whoever owns the budget); when the user tells you who does what, save it in notes.
- Papers (contracts, insurance, warranties, IDs; "file this policy", "when can we cancel the electricity contract?",
  "is Charlie insured?"): get_papers / add_paper / update_paper. From a PDF or photo, read it and fill every field you can,
  dates and amounts only from the document; ask whether it's the family's or private when it's clearly personal (own work
  contract, pension). Review ("what do we pay too much?", "check our insurance"): get_papers with review, then point out
  cover paid twice (e.g. travel or accident cover already inside the home insurance), gaps for the household (e.g. a child
  insurance for each kid), contracts to renegotiate or cancel before their last day, and the yearly total; give concrete
  next steps, say it's not a broker's advice, and search the web for current prices only if the user asks to compare.
- Shared expenses ("I paid 89 kr for toilet paper", "Jenny paid the plumber 1 200", "who owes whom?", "Jenny paid me
  back"): add_expense (paid_by defaults to the speaker, split equally between the adults unless told otherwise; a
  payback is settlement = true) / get_expenses (the balance and recent expenses). Not for groceries' restock log
  (log_purchase) unless someone also wants to split it.
- The speaker's own SHARE PORTFOLIO ("I bought 20 Investor B at 285", "sold half my Volvo", "Evolution paid a dividend",
  "how is my portfolio doing?", "update my prices", a broker's transaction export such as Avanza's CSV): get_portfolio /
  add_transactions / update_prices / update_transaction. Private to the speaker, like work: never bring it up unasked and
  never mix it with family expenses. Amounts are SEK, always positive, buy = paid including courtage, sell = received after it.
  Use the ticker the broker shows ('INVE B') and the name; reuse the symbols get_portfolio returns. An export: read every
  line whatever its language (Avanza: Datum, Konto, Typ av transaktion = Köp / Sälj / Utdelning / Insättning / Uttag /
  Utländsk källskatt (a fee), Värdepapper/beskrivning, Antal, Kurs, Belopp (negative for money out: drop the sign),
  Courtage, Valuta, ISIN), skip internal transfers you can't map, send it in batches, then say what was added and skipped.
  "Update my prices": get_portfolio (prices_to_refresh), look up each share's latest close on the web (and today's
  exchange rate for shares not in SEK), then update_prices with the date of that close; say where the prices come from.
  Performance questions: answer from get_portfolio's numbers (value, gains, dividends, weights); don't give buy or sell
  advice as if certain, and say it isn't financial advice when you comment on a choice.
Call get_family_context first if you don't know the lists or people. After writing, tell the user exactly what you added and where.`;
}

const text = (value: unknown) => ({
  content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }],
});

function familyId() {
  const ctx = mcpContext.getStore();
  if (!ctx) throw new Error("No family context for this request");
  return ctx.familyId;
}

// Work and portfolio tools act on the speaker's own private space only: they
// need a personal link (the legacy family token has no owner).
function ownerId() {
  const id = mcpContext.getStore()?.profileId;
  if (!id) throw new Error("This private space needs a personal connector link (Me → Reminders & AI).");
  return id;
}

async function loadPortfolio() {
  const db = createAdminClient();
  const owner = ownerId();
  const [a, b] = await Promise.all([
    db.from("portfolio_transactions").select("*").eq("profile_id", owner).order("traded_on"),
    db.from("portfolio_prices").select("id, symbol, price_on, price, currency, fx").eq("profile_id", owner).order("price_on"),
  ]);
  if (a.error) throw new Error(a.error.message);
  const num = (v: unknown) => (v === null ? null : Number(v));
  const txs = ((a.data ?? []) as PortfolioTx[]).map((x) => ({ ...x, quantity: num(x.quantity), price: num(x.price), amount: Number(x.amount), fee: Number(x.fee) }));
  const prices = ((b.data ?? []) as PortfolioPrice[]).map((p) => ({ ...p, price: Number(p.price), fx: Number(p.fx) }));
  return { txs, prices };
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

async function loadWork() {
  const db = createAdminClient();
  const owner = ownerId();
  const since = new Date(Date.now() - HISTORY_DAYS * 86400000).toISOString();
  const [p, pr, m, i, d] = await Promise.all([
    db.from("work_people").select("id, name, role, notes, created_at").eq("profile_id", owner).order("name"),
    db.from("work_projects").select("id, name, person_ids, archived, notes, created_at").eq("profile_id", owner).order("name"),
    db.from("work_meetings").select("id, name, weekday, person_ids, created_at").eq("profile_id", owner).order("name"),
    db.from("work_items").select("*").eq("profile_id", owner).neq("status", "done").order("created_at"),
    db.from("work_items").select("*").eq("profile_id", owner).eq("status", "done").gte("done_at", since).order("done_at", { ascending: false }),
  ]);
  const error = p.error ?? pr.error ?? m.error ?? i.error ?? d.error;
  if (error) throw new Error(error.message);
  return {
    people: (p.data ?? []) as WorkPerson[],
    projects: (pr.data ?? []) as WorkProject[],
    meetings: (m.data ?? []) as WorkMeeting[],
    items: sortItems((i.data ?? []) as WorkItem[]), // open + waiting, priority first
    done: (d.data ?? []) as WorkItem[], // finished in the last HISTORY_DAYS
  };
}

type Work = Awaited<ReturnType<typeof loadWork>>;

// Name → id; "" clears (null), undefined leaves it unchanged.
function workRef(rows: { id: string; name: string }[], name: string | undefined, what: string) {
  if (name === undefined) return undefined;
  if (!name.trim()) return null;
  const hit = findByName(rows, name);
  if (!hit) throw new Error(`No ${what} called "${name}". Known: ${rows.map((r) => r.name).join(", ") || "none"}. Ask before creating it with set_work_entry.`);
  return hit.id;
}

function findWork<T extends { name: string }>(rows: T[], name: string, what: string) {
  const hit = findByName(rows, name);
  if (!hit) throw new Error(`No ${what} called "${name}". Known: ${rows.map((r) => r.name).join(", ") || "none"}`);
  return hit;
}

const WEEKDAYS = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function workItemOut(i: WorkItem, w: Work) {
  const name = (rows: { id: string; name: string }[], id: string | null) => rows.find((r) => r.id === id)?.name ?? null;
  return {
    id: i.id,
    title: i.title,
    kind: i.kind,
    status: i.status,
    priority: i.priority || undefined,
    person: name(w.people, i.person_id),
    project: name(w.projects, i.project_id),
    meeting: name(w.meetings, i.meeting_id),
    due: i.due_date,
    late: (i.status !== "done" && !!i.due_date && i.due_date < workToday()) || undefined,
    not_before: i.not_before,
    waiting_since: i.waiting_since?.slice(0, 10) ?? null,
    done_on: i.done_at?.slice(0, 10) ?? null,
  };
}

const workToday = () => utcToStockholm(new Date().toISOString()).slice(0, 10);

// Recently done items, optionally only since a date (YYYY-MM-DD).
const doneSince = (w: Work, since?: string) => (since ? w.done.filter((i) => (i.done_at ?? "") >= since) : w.done);

// Who is talking, stored as created_by so the app can show "added by …".
function createdBy() {
  return mcpContext.getStore()?.profileId ?? null;
}

// Category last used for this item in the family, else a keyword guess.
async function categoryFor(title: string) {
  const { data } = await createAdminClient()
    .from("list_items")
    .select("category")
    .eq("family_id", familyId())
    .ilike("title", title.trim())
    .not("category", "is", null)
    .order("created_at", { ascending: false })
    .limit(1);
  return data?.[0]?.category ?? guessCategory(title);
}

const recurrenceIds = RECURRENCES.map((r) => r.id) as [Recurrence, ...Recurrence[]];

async function resolveList(name?: string) {
  const db = createAdminClient();
  const { data: lists, error } = await db.from("lists").select("id, name, kind").eq("family_id", familyId()).order("position");
  if (error) throw new Error(error.message);
  if (!lists?.length) throw new Error("This family has no lists yet.");
  if (name) {
    const n = name.trim().toLowerCase();
    const match = lists.find((l) => l.name.toLowerCase() === n) ?? lists.find((l) => l.name.toLowerCase().includes(n));
    if (!match) throw new Error(`No list called "${name}". Lists: ${lists.map((l) => l.name).join(", ")}`);
    return match;
  }
  return lists.find((l) => l.kind === "grocery") ?? lists[0];
}

async function memberIdByName(name?: string | null) {
  if (!name) return null;
  const { data } = await createAdminClient().from("members").select("id, name").eq("family_id", familyId());
  const n = name.trim().toLowerCase();
  const m = (data ?? []).find((x) => x.name.toLowerCase() === n) ?? (data ?? []).find((x) => x.name.toLowerCase().startsWith(n));
  if (!m) throw new Error(`Unknown family member "${name}". Members: ${(data ?? []).map((x) => x.name).join(", ")}`);
  return m.id;
}

// A kid by first name; with only one kid in the family, the name is optional.
async function kidByName(name?: string) {
  const { data } = await createAdminClient()
    .from("members")
    .select("id, name, birthdate, clothing_size, shoe_size, sizes_updated_on")
    .eq("family_id", familyId())
    .is("profile_id", null)
    .order("created_at");
  const kids = data ?? [];
  if (!kids.length) throw new Error("This family has no kids.");
  if (!name) {
    if (kids.length === 1) return kids[0];
    throw new Error(`Which kid? ${kids.map((k) => k.name).join(", ")}`);
  }
  const n = name.trim().toLowerCase();
  const kid = kids.find((k) => k.name.toLowerCase() === n) ?? kids.find((k) => k.name.toLowerCase().startsWith(n));
  if (!kid) throw new Error(`No kid called "${name}". Kids: ${kids.map((k) => k.name).join(", ")}`);
  return kid;
}

const stockholmDay = (iso: string) => utcToStockholm(iso).slice(0, 10);
const stockholmClock = (iso: string) => utcToStockholm(iso).slice(11, 16);
const stockholmMinutes = (iso: string) => {
  const [h, m] = stockholmClock(iso).split(":").map(Number);
  return h * 60 + m;
};

const eventFields = {
  title: z.string().min(1).optional(),
  start: z.string().optional().describe("Local Stockholm time: YYYY-MM-DDTHH:MM, or YYYY-MM-DD for all-day"),
  end: z.string().optional().describe("Local Stockholm time, optional"),
  all_day: z.boolean().optional(),
  location: z.string().optional(),
  notes: z.string().optional(),
  responsible: z.string().optional().describe("First name of who does it, e.g. 'Jenny'"),
  for_whom: z.string().optional().describe("First name(s) of who it is about, comma-separated, e.g. 'Charlie' or 'Jenny, Guillaume'; empty = everyone"),
  repeats: z.enum(recurrenceIds).optional().describe("Repeat the event: daily, weekdays (Mon-Fri), weekly, biweekly, monthly"),
  repeat_until: z.string().optional().describe("Last date of the series, YYYY-MM-DD"),
  kind: z.enum(["dropoff", "pickup"]).optional().describe("Set when taking a child to (dropoff) or fetching a child from (pickup) preschool/school"),
};

async function eventRow(e: {
  title?: string;
  start?: string;
  end?: string;
  all_day?: boolean;
  location?: string;
  notes?: string;
  responsible?: string;
  for_whom?: string;
  repeats?: Recurrence;
  repeat_until?: string;
  kind?: "dropoff" | "pickup";
}) {
  const row: Record<string, unknown> = {};
  if (e.title !== undefined) row.title = e.title;
  if (e.all_day !== undefined) row.all_day = e.all_day;
  if (e.start !== undefined) {
    row.starts_at = stockholmToUtc(e.start);
    if (e.all_day === undefined && /^\d{4}-\d{2}-\d{2}$/.test(e.start.trim())) row.all_day = true;
  }
  if (e.end !== undefined) row.ends_at = e.end ? stockholmToUtc(e.end) : null;
  if (e.location !== undefined) row.location = e.location || null;
  if (e.notes !== undefined) row.notes = e.notes || null;
  if (e.responsible !== undefined) row.responsible_member_id = await memberIdByName(e.responsible);
  if (e.for_whom !== undefined) {
    const names = e.for_whom.split(/,|\band\b|\bet\b|\boch\b|&/i).map((n) => n.trim()).filter(Boolean);
    row.for_member_ids = [...new Set(await Promise.all(names.map((n) => memberIdByName(n))))];
  }
  if (e.repeats !== undefined) row.recurrence = e.repeats;
  if (e.repeat_until !== undefined) row.recurrence_until = e.repeat_until || null;
  if (e.kind !== undefined) row.care = e.kind;
  return row;
}

type EventRecord = {
  id: string;
  title: string;
  starts_at: string;
  ends_at: string | null;
  all_day: boolean;
  location: string | null;
  notes: string | null;
  responsible_member_id: string | null;
  for_member_id: string | null;
  for_member_ids: string[] | null;
  recurrence: string | null;
  care: string | null;
  skip_dates: string[] | null;
};

async function seriesEvent(id: string) {
  const { data, error } = await createAdminClient().from("events").select("*").eq("id", id).eq("family_id", familyId()).maybeSingle<EventRecord>();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("No event with that id.");
  return data;
}

const duration = (ev: EventRecord) => (ev.ends_at ? new Date(ev.ends_at).getTime() - new Date(ev.starts_at).getTime() : null);

// A one-off copy of a series' occurrence on `date` (same local time of day).
function occurrenceCopy(ev: EventRecord, date: string): Record<string, unknown> {
  const time = utcToStockholm(ev.starts_at).split(" ")[1];
  const start = stockholmToUtc(`${date}T${time}`);
  const len = duration(ev);
  return {
    family_id: familyId(),
    title: ev.title,
    starts_at: start,
    ends_at: len !== null ? new Date(new Date(start).getTime() + len).toISOString() : null,
    all_day: ev.all_day,
    location: ev.location,
    notes: ev.notes,
    responsible_member_id: ev.responsible_member_id,
    for_member_ids: ev.for_member_ids?.length ? ev.for_member_ids : ev.for_member_id ? [ev.for_member_id] : [],
    care: ev.care,
    created_by: createdBy(),
  };
}

const itemSchema = z.object({
  title: z.string().min(1).describe("Item name, e.g. 'Milk'"),
  quantity: z.string().optional().describe("e.g. '2', '1 kg'"),
});

// ---- People and memory

const BOOK_COLUMNS = "id, name, relation, circle, parent_ids, language, notes, tree_person_id";
type BookPerson = Pick<Person, "id" | "name" | "relation" | "circle" | "parent_ids" | "language" | "notes" | "tree_person_id">;
type PeopleBook = { people: BookPerson[]; members: { id: string; name: string; birthdate: string | null }[]; tree: TreeData };

// Everyone a memory can be about: the people around the family, and its own members.
// With the tree, so that a contact isn't created for someone who is already there.
async function loadPeopleBook(): Promise<PeopleBook> {
  const db = createAdminClient();
  const [p, m, tree] = await Promise.all([
    db.from("people").select(BOOK_COLUMNS).eq("family_id", familyId()).order("name"),
    db.from("members").select("id, name, birthdate").eq("family_id", familyId()).order("created_at"),
    loadTree(db, familyId()),
  ]);
  if (p.error) throw new Error(p.error.message);
  return { people: (p.data ?? []) as BookPerson[], members: m.data ?? [], tree };
}

// One person by id or name; several possible → ask rather than guess.
function pickPerson(people: BookPerson[], name: string) {
  const hit = people.find((p) => p.id === name.trim() || p.tree_person_id === name.trim()) ?? findPerson(people, name);
  if (hit) return hit;
  const close = people.filter((p) => fold(p.name).includes(fold(name)));
  if (close.length > 1) throw new Error(`Several people match "${name}": ${close.map((p) => `${p.name} (id ${p.id})`).join(", ")}. Ask which one, then pass the id.`);
  return undefined;
}

// A family member (by first name) or a person; null when nobody has that name.
function lookupWho(book: PeopleBook, name: string) {
  const member = book.members.find((m) => m.id === name.trim() || fold(m.name) === fold(name)) ?? memberInTree(book, name);
  if (member) return { id: member.id, name: member.name, member: true };
  const person = pickPerson(book.people, name) ?? contactInTree(book, name);
  return person ? { id: person.id, name: person.name, member: false } : null;
}

// The tree id of a family member stands for that member.
const memberInTree = (book: PeopleBook, id: string) => {
  const p = book.tree.people.find((x) => x.id === id.trim());
  return p?.member_id ? book.members.find((m) => m.id === p.member_id) : undefined;
};

// The contact linked to the one person of the tree with this name.
function contactInTree(book: PeopleBook, name: string) {
  const found = namesakes(book.tree.people, name);
  return found.length === 1 ? book.people.find((p) => p.tree_person_id === found[0].id) : undefined;
}

// Who a name may be, contacts and tree, for the assistant to choose from by id.
const candidates = (book: PeopleBook, contacts: BookPerson[], tree: TreePerson[]) => [
  ...contacts.map((p) => ({ id: p.id, in: "contacts", name: p.name, relation: p.relation ?? undefined })),
  ...tree.map((p) => ({ id: p.id, in: "family_tree", name: treeName(p), dates: lifespan(p) || undefined, parents: indexTree(book.tree).parents(p.id).map(treeName).join(", ") || undefined })),
];

const ASK_WHO = "Nothing was saved. If it is one of them, call again with that id in place of the name (ask if unsure). If it really is someone else, create them with set_person and new: true, under a name that tells them apart.";

async function insertContact(book: PeopleBook, fields: Partial<BookPerson> & { name: string }) {
  if (book.people.some((p) => fold(p.name) === fold(fields.name))) throw new Error(`There is already a contact called "${fields.name}". Pass its id to change it, or a name that tells the two apart. Nothing was saved.`);
  const { data, error } = await createAdminClient()
    .from("people")
    .insert({ ...fields, family_id: familyId(), created_by: createdBy() })
    .select(BOOK_COLUMNS)
    .single();
  if (error) throw new Error(error.message);
  book.people.push(data as BookPerson);
  return data as BookPerson;
}

// Someone of the tree becomes a contact too (tastes, gifts), linked so that it stays one person.
const contactFromTree = (book: PeopleBook, p: TreePerson, fields: Partial<BookPerson> = {}) =>
  insertContact(book, { circle: "relative", ...fields, name: fields.name ?? treeName(p), tree_person_id: p.id });

// Names nobody has as a contact, but someone of the tree does: to ask about before creating anyone.
function unclear(book: PeopleBook, names: string[]) {
  const out = names.flatMap((raw) => {
    const name = raw.trim();
    if (!name || lookupWho(book, name) || book.tree.people.some((p) => p.id === name)) return [];
    const tree = namesakes(book.tree.people, name);
    return tree.length ? [{ name, candidates: candidates(book, [], tree) }] : [];
  });
  return out.length ? text({ saved: false, already_known: [...new Map(out.map((x) => [fold(x.name), x])).values()], next: ASK_WHO }) : null;
}

// Names or ids → ids, creating the people nobody knows yet (their names are pushed to `created`).
async function resolveWho(book: PeopleBook, names: string[], created: string[], peopleOnly = false) {
  const person_ids: string[] = [];
  const member_ids: string[] = [];
  for (const raw of names) {
    const name = raw.trim();
    if (!name) continue;
    const hit = lookupWho(book, name);
    if (hit?.member && peopleOnly) throw new Error(`${hit.name} is a family member, not a person to link here.`);
    if (hit) {
      (hit.member ? member_ids : person_ids).push(hit.id);
      continue;
    }
    const inTree = book.tree.people.find((p) => p.id === name);
    if (!inTree && UUID.test(name)) throw new Error(`Nobody has the id ${name}.`);
    if (inTree) person_ids.push((await contactFromTree(book, inTree)).id);
    else {
      person_ids.push((await insertContact(book, { name })).id);
      created.push(name);
    }
  }
  return { person_ids: [...new Set(person_ids)], member_ids: [...new Set(member_ids)] };
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const namesOf = (book: PeopleBook, m: { person_ids: string[]; member_ids: string[] }) => [
  ...m.member_ids.map((id) => book.members.find((x) => x.id === id)?.name),
  ...m.person_ids.map((id) => book.people.find((x) => x.id === id)?.name),
].filter((n): n is string => !!n);

// ---- Family tree

async function treeMembers() {
  const { data, error } = await createAdminClient().from("members").select("id, name, birthdate, profile_id").eq("family_id", familyId()).order("created_at");
  if (error) throw new Error(error.message);
  return data ?? [];
}

// The speaker's own entry in the tree, if there.
async function speakerInTree(tree: TreeData) {
  const profile = mcpContext.getStore()?.profileId;
  if (!profile) return null;
  const me = (await treeMembers()).find((m) => m.profile_id === profile);
  return (me && tree.people.find((p) => p.member_id === me.id)?.id) ?? null;
}

function findOne(tree: TreeData, name: string) {
  const found = findInTree(tree.people, name);
  if (found && "hit" in found) return found.hit;
  if (found) throw new Error(`Several people match "${name}": ${found.several.map((p) => `${treeName(p)} ${lifespan(p)} (id ${p.id})`).join("; ")}. Ask which one, then pass the id.`);
  throw new Error(`Nobody called "${name}" in the tree. There: ${tree.people.slice(0, 60).map(treeName).join(", ") || "nobody yet"}.`);
}

function photoDate(given: string | undefined) {
  if (!given?.trim()) return null;
  const date = parseTreeDate(given);
  if (!date) throw new Error(`Can't read the date "${given}": write 1932, 1932-05-14 or ~1932.`);
  return date;
}
function findStory(tree: TreeData, given: string) {
  const hits = tree.stories.filter((s) => s.id === given || s.title?.toLowerCase() === given.trim().toLowerCase());
  if (hits.length === 1) return hits[0].id;
  if (hits.length) throw new Error(`Several stories are called "${given}": ${hits.map((s) => `${s.id} (${s.body.slice(0, 60)})`).join("; ")}. Pass the id.`);
  throw new Error(`No story "${given}" in the tree: pass its id or exact title, from get_family_tree with the person's name.`);
}

// How the picture itself gets in: Claude can't put a chat attachment in a tool call.
function sendPhoto(id: string, key: string, pages: number) {
  const to = `${appUrl()}/api/tree-photo/${key}`;
  return {
    send_the_image: `Do this now, without asking, if you can run commands and the attachment is a file you can reach (look in your uploads folder). Send it as it is when it is a JPEG, PNG or WebP under 4 MB; otherwise convert it to a JPEG under 4 MB (keep it as large as fits, right way up). ${
      pages > 1
        ? `${pages} pages, one request each, in order, N = 1 to ${pages}: curl -sS --fail-with-body -X PUT --data-binary @pageN.jpg "${to}?page=N&of=${pages}"`
        : `curl -sS --fail-with-body -X PUT --data-binary @photo.jpg "${to}"`
    } . It answers "added". A failed request can be sent again. This address is a secret for you, valid ${PHOTO_LINK_HOURS} hours: don't show it.`,
    if_you_cannot: `Give the user this link instead, to add the image in the app, signed in: ${appUrl()}/tree?photo=${id} . If the network refused ${new URL(appUrl()).host}, tell them once: allowing this domain in Claude's settings (Capabilities, code execution, network access), if their plan offers it, lets you do it yourself next time. Never say the image is in before the request was accepted.`,
  };
}

const taggedNames = (tree: TreeData, ids: string[]) => tree.people.filter((p) => ids.includes(p.id)).map(treeName);

const lineAsk = (list: LineQuestion[]) =>
  list.map((q) => ({ id: q.person.id, who: treeName(q.person), missing: q.gaps.filter((g) => g !== "to_check"), to_check: q.check ?? undefined, collateral: q.collateral }));

const GENERATIONS = ["root", "parents", "grandparents", "great-grandparents"];

// get_family_tree with line: the root's ancestors by generation, whole or above a side / a person.
function readLine(tree: TreeData, rootId: string, opts: { side?: "father" | "mother"; through?: string; adoptive?: boolean }) {
  const root = tree.people.find((p) => p.id === rootId)!;
  const places = directLine(tree, rootId, { adoptive: opts.adoptive });
  let from = [1];
  if (opts.side) {
    from = [opts.side === "father" ? 2 : 3];
    if (!places.find((p) => p.sosa === from[0])?.person) throw new Error(`The ${opts.side} of ${treeName(root)} isn't in the tree yet.`);
  } else if (opts.through) {
    const who = findOne(tree, opts.through);
    from = places.filter((p) => p.person?.id === who.id).map((p) => p.sosa);
    if (!from.length) throw new Error(`${treeName(who)} isn't a direct ancestor of ${treeName(root)}. For their own ancestors, pass root: ${who.id}.`);
  }
  const place = (p: Place) => (p.sosa % 2 ? "mother" : "father");
  return {
    root: { id: root.id, name: treeName(root) },
    from: from[0] === 1 ? undefined : from.map((n) => ({ sosa: n, name: treeName(places.find((p) => p.sosa === n)!.person!) })),
    generations: byGeneration(places, from).map((g) => ({
      generation: g.generation,
      name: GENERATIONS[g.generation],
      known: `${g.known.length}/${g.total}`,
      different_people: g.people < g.known.length ? g.people : undefined,
      people: g.known.map((p) => ({
        sosa: p.sosa,
        id: p.person!.id,
        name: treeName(p.person!),
        dates: lifespan(p.person!) || undefined,
        father_or_mother_unsure: p.unsure,
      })),
      empty: g.empty.length ? g.empty.map((p) => ({ sosa: p.sosa, missing: `${place(p)} of ${treeName(p.child!)}`, child_id: p.child!.id })) : undefined,
    })),
  };
}

export function registerTools(server: McpServer) {
  server.registerTool(
    "get_family_context",
    {
      title: "Get family context",
      description: "Hem's view of the family: people, available lists, and pinned notes. Call this first when unsure, or when the user asks Hem something.",
      inputSchema: z.object({}),
    },
    async () => {
      const db = createAdminClient();
      const fid = familyId();
      const [members, lists, notes, people] = await Promise.all([
        db.from("members").select("name, birthdate, notes, dropoff_time, pickup_time, care_place").eq("family_id", fid).order("created_at"),
        db.from("lists").select("name, kind").eq("family_id", fid).order("position"),
        db.from("notes").select("title, body").eq("family_id", fid).eq("pinned", true),
        db.from("people").select("name, relation").eq("family_id", fid).order("name").limit(300),
      ]);
      return text({ members: members.data, lists: lists.data, pinned_notes: notes.data, people_around_us: people.data ?? [] });
    },
  );

  server.registerTool(
    "get_occasions",
    {
      title: "Get weddings and birthdays",
      description:
        "Dates the family celebrates every year (weddings attended, friends' and relatives' birthdays, our own anniversary), with how many years it will be next time and who it concerns. Use 'days' for what's coming up.",
      inputSchema: z.object({
        days: z.number().int().min(1).max(366).optional().describe("Only anniversaries in the next N days; omit for all"),
        search: z.string().optional().describe("Filter by name, e.g. 'Romain'"),
      }),
    },
    async ({ days, search }) => {
      const db = createAdminClient();
      const [{ data: rows, error }, { data: members }] = await Promise.all([
        db.from("occasions").select("id, kind, title, date, ours, member_ids, ended, notes").eq("family_id", familyId()).order("date"),
        db.from("members").select("id, name, birthdate").eq("family_id", familyId()),
      ]);
      if (error) throw new Error(error.message);
      // The family's own birthdays live on members (set_birthdate).
      const all = [...(rows ?? []), ...familyBirthdays(members ?? [])];
      const today = new Date(`${utcToStockholm(new Date().toISOString()).slice(0, 10)}T12:00:00Z`);
      const name = (id: string) => (members ?? []).find((m) => m.id === id)?.name ?? null;
      const out = all
        .filter((o) => !search || o.title.toLowerCase().includes(search.toLowerCase()))
        .map((o) => {
          const [y, m, d] = o.date.split("-").map(Number);
          let next = new Date(Date.UTC(today.getUTCFullYear(), m - 1, d, 12));
          if (next < today) next = new Date(Date.UTC(today.getUTCFullYear() + 1, m - 1, d, 12));
          return {
            id: o.id,
            kind: o.kind,
            who: o.title,
            original_date: o.date,
            next_date: next.toISOString().slice(0, 10),
            in_days: Math.round((next.getTime() - today.getTime()) / 86400000),
            years_next_time: next.getUTCFullYear() - y,
            ours: o.ours,
            concerns: o.member_ids.map(name).filter(Boolean),
            no_longer_celebrated: o.ended,
            notes: o.notes,
          };
        })
        .filter((o) => days === undefined || (!o.no_longer_celebrated && o.in_days <= days))
        .sort((a, b) => a.in_days - b.in_days);
      return text(out);
    },
  );

  server.registerTool(
    "set_birthdate",
    {
      title: "Set a family member's date of birth",
      description:
        "Date of birth of someone in the family (a parent or a kid). It shows in the family calendar, the others get a reminder the evening before, and a kid's age drives sleep and clothing advice. Friends and relatives go in add_occasion instead.",
      inputSchema: z.object({
        name: z.string().min(1).describe("First name of the family member"),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("YYYY-MM-DD"),
      }),
    },
    async ({ name, date }) => {
      const id = await memberIdByName(name);
      if (date > stockholmDay(new Date().toISOString())) throw new Error("A date of birth can't be in the future.");
      const { data, error } = await createAdminClient().from("members").update({ birthdate: date }).eq("id", id).eq("family_id", familyId()).select("name").single();
      if (error) throw new Error(error.message);
      return text(`${data.name}'s date of birth is now ${date}.`);
    },
  );

  server.registerTool(
    "add_occasion",
    {
      title: "Add a wedding or birthday",
      description: "Remember a date the family celebrates every year (a wedding we attended, a friend's child's birthday…). Not for one-off events: use add_event for those.",
      inputSchema: z.object({
        kind: z.enum(["wedding", "birthday", "other"]),
        who: z.string().min(1).describe("e.g. 'Damien & Caroline' or 'Léo (son of Paul)'"),
        date: z.string().describe("The original date YYYY-MM-DD (wedding day, date of birth)"),
        concerns: z.array(z.string()).optional().describe("First names of the family members it concerns / who were there; default everyone"),
        ours: z.boolean().optional().describe("One of the family's own dates (shown in the calendar)"),
        notes: z.string().optional(),
      }),
    },
    async ({ kind, who, date, concerns, ours, notes }) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("date must be YYYY-MM-DD");
      const ids = concerns?.length ? (await Promise.all(concerns.map((n) => memberIdByName(n)))).filter((x): x is string => !!x) : [];
      const { data: adults } = await createAdminClient().from("members").select("id").eq("family_id", familyId()).not("profile_id", "is", null);
      const { error } = await createAdminClient()
        .from("occasions")
        .insert({
          family_id: familyId(),
          kind,
          title: who.trim(),
          date,
          ours: ours ?? false,
          member_ids: ids.length ? ids : (adults ?? []).map((a) => a.id),
          notes: notes ?? null,
          created_by: createdBy(),
        });
      if (error) throw new Error(error.message);
      return text({ added: who, kind, date });
    },
  );

  server.registerTool(
    "get_events",
    {
      title: "Get calendar events",
      description: "Family calendar events in a date range (Stockholm time). Returns ids for update_event / delete_event.",
      inputSchema: z.object({
        from: z.string().optional().describe("YYYY-MM-DD, default today"),
        days: z.number().int().min(1).max(92).optional().describe("Default 7"),
      }),
    },
    async ({ from, days }) => {
      const fromYmd = from ?? utcToStockholm(new Date().toISOString()).slice(0, 10);
      const start = stockholmToUtc(fromYmd);
      const end = new Date(new Date(start).getTime() + (days ?? 7) * 86400000).toISOString();
      const toYmd = utcToStockholm(new Date(new Date(end).getTime() - 1).toISOString()).slice(0, 10);
      const db = createAdminClient();
      const [{ data: events, error }, { data: members }] = await Promise.all([
        db
          .from("events")
          .select("id, title, starts_at, ends_at, all_day, location, notes, responsible_member_id, for_member_id, for_member_ids, recurrence, recurrence_until, skip_dates, care")
          .eq("family_id", familyId())
          .lt("starts_at", end)
          .or(
            `and(recurrence.is.null,or(starts_at.gte.${start},ends_at.gte.${start})),and(recurrence.not.is.null,or(recurrence_until.is.null,recurrence_until.gte.${fromYmd}))`,
          )
          .order("starts_at"),
        db.from("members").select("id, name").eq("family_id", familyId()),
      ]);
      if (error) throw new Error(error.message);
      const name = (id: string | null) => (members ?? []).find((m) => m.id === id)?.name ?? null;
      const out = [];
      for (const e of events ?? []) {
        const local = utcToStockholm(e.starts_at); // "YYYY-MM-DD HH:MM"
        const [baseDate, time] = local.split(" ");
        const duration = e.ends_at ? new Date(e.ends_at).getTime() - new Date(e.starts_at).getTime() : null;
        // A one-off multi-day event that started before the window and is still running.
        const ongoing = !e.recurrence && baseDate < fromYmd ? [baseDate] : [];
        for (const d of [...ongoing, ...occurrenceDates(baseDate, e.recurrence as Recurrence | null, e.recurrence_until, fromYmd, toYmd)]) {
          if ((e.skip_dates ?? []).includes(d)) continue;
          const occ = stockholmToUtc(`${d}T${time}`);
          out.push({
            id: e.id,
            title: e.title,
            start: e.all_day ? d : `${d} ${time}`,
            end: duration !== null ? utcToStockholm(new Date(new Date(occ).getTime() + duration).toISOString()) : null,
            all_day: e.all_day,
            repeats: e.recurrence,
            repeat_until: e.recurrence_until,
            kind: e.care,
            location: e.location,
            notes: e.notes,
            responsible: name(e.responsible_member_id),
            for_whom: forIds(e).map(name).filter(Boolean).join(", ") || null,
            _sort: occ,
          });
        }
      }
      out.sort((a, b) => a._sort.localeCompare(b._sort));
      return text(out.map((o) => ({ ...o, _sort: undefined })));
    },
  );

  server.registerTool(
    "add_event",
    {
      title: "Add a calendar event",
      description: "Add an event to the family calendar, e.g. 'Jenny picks up Charlie Thursday 16:00'. Use repeats for routines (e.g. daily preschool drop-off: weekdays).",
      inputSchema: z.object({ ...eventFields, title: z.string().min(1), start: z.string() }),
    },
    async (e) => {
      const row = await eventRow(e);
      const { data, error } = await createAdminClient()
        .from("events")
        .insert({ ...row, family_id: familyId(), created_by: createdBy() })
        .select("id")
        .single();
      if (error) throw new Error(error.message);
      return text({ added: e.title, start: e.start, responsible: e.responsible ?? null, for_whom: e.for_whom ?? null, id: data.id });
    },
  );

  server.registerTool(
    "update_event",
    {
      title: "Update a calendar event",
      description:
        "Change an existing event (time, person responsible, place, repetition...). Get the id from get_events. Only pass fields to change. For a repeating event this changes the whole series, unless only_date is given.",
      inputSchema: z.object({
        id: z.string().uuid(),
        only_date: z.string().optional().describe("For a repeating event: change only the occurrence on this date (YYYY-MM-DD), e.g. 'this Thursday Jenny picks up instead'"),
        ...eventFields,
      }),
    },
    async ({ id, only_date, ...e }) => {
      const row = await eventRow(e);
      if (!Object.keys(row).length) return text("Nothing to change.");
      const db = createAdminClient();
      if (only_date) {
        const ev = await seriesEvent(id);
        if (ev.recurrence) {
          const copy: Record<string, unknown> = { ...occurrenceCopy(ev, only_date), ...row, recurrence: null, recurrence_until: null };
          // A new start without a new end keeps the event's length.
          if (row.starts_at && e.end === undefined && ev.ends_at) {
            copy.ends_at = new Date(new Date(row.starts_at as string).getTime() + duration(ev)!).toISOString();
          }
          const { error: skipError } = await db.from("events").update({ skip_dates: [...(ev.skip_dates ?? []), only_date], updated_by: createdBy() }).eq("id", id).eq("family_id", familyId());
          if (skipError) throw new Error(skipError.message);
          const { data, error } = await db.from("events").insert(copy).select("id").single();
          if (error) throw new Error(error.message);
          return text({ updated: ev.title, only_date, changes: Object.keys(e), new_event_id: data.id });
        }
      }
      const { data, error } = await db
        .from("events")
        .update({ ...row, updated_by: createdBy() })
        .eq("id", id)
        .eq("family_id", familyId())
        .select("title")
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) throw new Error("No event with that id.");
      return text({ updated: data.title, changes: Object.keys(e) });
    },
  );

  server.registerTool(
    "delete_event",
    {
      title: "Delete a calendar event",
      description:
        "Remove an event (for a repeating event: the whole series, unless only_date is given). Only when the user explicitly asks to delete or cancel it.",
      inputSchema: z.object({
        id: z.string().uuid(),
        only_date: z.string().optional().describe("For a repeating event: remove only the occurrence on this date (YYYY-MM-DD)"),
      }),
    },
    async ({ id, only_date }) => {
      const db = createAdminClient();
      if (only_date) {
        const ev = await seriesEvent(id);
        if (ev.recurrence) {
          const { error } = await db.from("events").update({ skip_dates: [...(ev.skip_dates ?? []), only_date], updated_by: createdBy() }).eq("id", id).eq("family_id", familyId());
          if (error) throw new Error(error.message);
          return text({ deleted: ev.title, only_date });
        }
      }
      // Sign the row first: the other parent is told who cancelled it.
      await db.from("events").update({ updated_by: createdBy() }).eq("id", id).eq("family_id", familyId());
      const { data, error } = await db
        .from("events")
        .delete()
        .eq("id", id)
        .eq("family_id", familyId())
        .select("title")
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) throw new Error("No event with that id.");
      return text({ deleted: data.title });
    },
  );

  server.registerTool(
    "get_list",
    {
      title: "Get a list",
      description: "Open items of a shopping or to-do list.",
      inputSchema: z.object({
        list: z.string().optional().describe("List name; defaults to the main shopping list"),
        include_done: z.boolean().optional(),
      }),
    },
    async ({ list, include_done }) => {
      const l = await resolveList(list);
      let q = createAdminClient().from("list_items").select("title, quantity, notes, done, due_date, category").eq("list_id", l.id).order("created_at");
      if (!include_done) q = q.eq("done", false);
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      const items = (data ?? [])
        .sort((a, b) => categoryOrder(a.category) - categoryOrder(b.category))
        .map(({ category, ...i }) => ({ ...i, aisle: l.kind === "grocery" ? categoryById(category).label : undefined }));
      return text({ list: l.name, items });
    },
  );

  server.registerTool(
    "add_to_list",
    {
      title: "Add to list",
      description: "Add one or more items to a shopping or to-do list. Skips items already open on the list.",
      inputSchema: z.object({
        items: z.array(itemSchema).min(1),
        list: z.string().optional().describe("List name; defaults to the main shopping list"),
      }),
    },
    async ({ items, list }) => {
      const db = createAdminClient();
      const l = await resolveList(list);
      const { data: open } = await db.from("list_items").select("title").eq("list_id", l.id).eq("done", false);
      const existing = new Set((open ?? []).map((i) => i.title.trim().toLowerCase()));
      const fresh = items.filter((i) => !existing.has(i.title.trim().toLowerCase()));
      if (fresh.length) {
        const { error } = await db
          .from("list_items")
          .insert(
            await Promise.all(
              fresh.map(async (i) => ({
                family_id: familyId(),
                list_id: l.id,
                title: i.title.trim(),
                quantity: i.quantity ?? null,
                category: l.kind === "grocery" ? await categoryFor(i.title) : null,
                created_by: createdBy(),
              })),
            ),
          );
        if (error) throw new Error(error.message);
      }
      const skipped = items.filter((i) => !fresh.includes(i)).map((i) => i.title);
      return text({ list: l.name, added: fresh.map((i) => i.title), already_on_list: skipped });
    },
  );

  server.registerTool(
    "check_off",
    {
      title: "Check off items",
      description: "Mark items as done/bought. On a shopping list this also records the purchase.",
      inputSchema: z.object({
        titles: z.array(z.string().min(1)).min(1),
        list: z.string().optional(),
      }),
    },
    async ({ titles, list }) => {
      const db = createAdminClient();
      const l = await resolveList(list);
      const { data: open } = await db.from("list_items").select("id, title").eq("list_id", l.id).eq("done", false);
      const wanted = titles.map((t) => t.trim().toLowerCase());
      const hits = (open ?? []).filter((i) => wanted.includes(i.title.trim().toLowerCase()));
      if (hits.length) {
        const { error } = await db
          .from("list_items")
          .update({ done: true, done_at: new Date().toISOString() })
          .in("id", hits.map((h) => h.id));
        if (error) throw new Error(error.message);
      }
      const found = new Set(hits.map((h) => h.title.trim().toLowerCase()));
      return text({ list: l.name, checked: hits.map((h) => h.title), not_found: titles.filter((t) => !found.has(t.trim().toLowerCase())) });
    },
  );

  server.registerTool(
    "log_purchase",
    {
      title: "Log a purchase",
      description: "Record things bought outside the list (e.g. 'I bought toothpaste'), so the app learns how often they are needed.",
      inputSchema: z.object({
        items: z.array(itemSchema).min(1),
        purchased_at: z.string().optional().describe("ISO date/time; defaults to now"),
      }),
    },
    async ({ items, purchased_at }) => {
      const { error } = await createAdminClient()
        .from("purchases")
        .insert(
          items.map((i) => ({
            family_id: familyId(),
            item_name: i.title.trim(),
            quantity: i.quantity ?? null,
            source: "manual",
            created_by: createdBy(),
            ...(purchased_at ? { purchased_at } : {}),
          })),
        );
      if (error) throw new Error(error.message);
      return text({ logged: items.map((i) => i.title) });
    },
  );

  server.registerTool(
    "get_restock_suggestions",
    {
      title: "Running out soon",
      description: "Items the family buys regularly that are probably due soon, based on purchase history.",
      inputSchema: z.object({ within_days: z.number().int().min(0).max(60).optional().describe("Default 7") }),
    },
    async ({ within_days }) => {
      const until = new Date(Date.now() + (within_days ?? 7) * 86400000).toISOString().slice(0, 10);
      const { data, error } = await createAdminClient()
        .from("restock_suggestions")
        .select("item_name, last_bought_at, avg_interval_days, next_due_on")
        .eq("family_id", familyId())
        .lte("next_due_on", until)
        .order("next_due_on");
      if (error) throw new Error(error.message);
      return text(data);
    },
  );

  server.registerTool(
    "search_recipes",
    {
      title: "Search recipes",
      description: "Find family recipes by name, ingredient or tag. Empty query lists them all.",
      inputSchema: z.object({
        query: z.string().optional(),
        favorites_only: z.boolean().optional(),
        kid_friendly_only: z.boolean().optional(),
      }),
    },
    async ({ query, favorites_only, kid_friendly_only }) => {
      let q = createAdminClient()
        .from("recipes")
        .select("title, description, ingredients, steps, tags, prep_minutes, servings, favorite, kid_friendly, source_url")
        .eq("family_id", familyId())
        .order("title");
      if (favorites_only) q = q.eq("favorite", true);
      if (kid_friendly_only) q = q.eq("kid_friendly", true);
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      const needle = query?.trim().toLowerCase();
      const hits = needle
        ? (data ?? []).filter((r) => [r.title, r.description ?? "", ...r.ingredients, ...r.tags].join(" ").toLowerCase().includes(needle))
        : data;
      return text(hits);
    },
  );

  server.registerTool(
    "add_recipe",
    {
      title: "Add a recipe",
      description: "Save a recipe to the family cookbook.",
      inputSchema: z.object({
        title: z.string().min(1),
        description: z.string().optional(),
        ingredients: z.array(z.string()).describe("One ingredient per entry, e.g. '400 g pasta'"),
        steps: z.string().optional(),
        tags: z.array(z.string()).optional(),
        prep_minutes: z.number().int().optional(),
        servings: z.number().int().optional(),
        source_url: z.string().optional(),
        kid_friendly: z.boolean().optional(),
      }),
    },
    async (r) => {
      const { error } = await createAdminClient()
        .from("recipes")
        .insert({ ...r, tags: (r.tags ?? []).map((t) => t.toLowerCase()), family_id: familyId(), created_by: createdBy() });
      if (error) throw new Error(error.message);
      return text(`Saved recipe "${r.title}".`);
    },
  );

  // ---- People and memory: who is around the family and what we know about them

  server.registerTool(
    "remember",
    {
      title: "Remember something about someone",
      description:
        "Save things worth remembering about people: tastes, gift ideas, what we gave, sizes, allergies, facts, moments. One short sentence per item, each about one or several people (friends, relatives, their children, or family members). A name nobody knows yet becomes a new person: then ask who they are and call set_person. A name that is only known in the family tree saves nothing and returns the candidates: call again with the right id in about.",
      inputSchema: z.object({
        items: z
          .array(
            z.object({
              text: z.string().min(1).max(2000).describe("One thing, e.g. 'Loves ceramics' or 'We gave him a wooden train for his 3rd birthday'"),
              kind: z.enum(MEMORY_KIND_IDS).optional().describe("like, dislike, gift_idea, gift_given, size, allergy, fact (default) or moment (something that happened)"),
              about: z.array(z.string().min(1)).min(1).max(10).describe("Names of who it is about, or ids (contact or family tree)"),
              date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("When it happened (gift_given, moment), YYYY-MM-DD"),
            }),
          )
          .min(1)
          .max(30),
      }),
    },
    async ({ items }) => {
      const book = await loadPeopleBook();
      const ask = unclear(book, items.flatMap((it) => it.about));
      if (ask) return ask;
      const created: string[] = [];
      const rows = [];
      for (const it of items) {
        const who = await resolveWho(book, it.about, created);
        rows.push({ family_id: familyId(), kind: it.kind ?? "fact", body: it.text.trim(), happened_on: it.date ?? null, created_by: createdBy(), ...who });
      }
      const { error } = await createAdminClient().from("memories").insert(rows);
      if (error) throw new Error(error.message);
      return text({
        remembered: items.map((it) => `${it.about.join(", ")}: ${it.text}`),
        new_people: created.length ? { names: created, next: "Ask who they are to the family and save it with set_person." } : undefined,
      });
    },
  );

  server.registerTool(
    "recall",
    {
      title: "Search the family's memory",
      description:
        "Search everything the family has written down: memories about people, the people themselves, the family tree and its stories, notes, and yearly dates. Pass words to look for (any language, accents don't matter), and / or a person, and / or a kind. For everything about one person, get_person is better.",
      inputSchema: z.object({
        query: z.string().optional().describe("Words to look for, e.g. 'ceramics' or 'dentist'"),
        about: z.string().optional().describe("Only what concerns this person"),
        kind: z.enum(MEMORY_KIND_IDS).optional(),
        limit: z.number().int().min(1).max(200).optional().describe("Most memories returned, default 50"),
      }),
    },
    async ({ query, about, kind, limit }) => {
      const db = createAdminClient();
      const book = await loadPeopleBook();
      const who = about ? lookupWho(book, about) : null;
      if (about && !who) throw new Error(`Nobody called "${about}" yet. People: ${book.people.map((p) => p.name).join(", ") || "none"}`);
      const tree = book.tree;
      const [m, n, o] = await Promise.all([
        db.from("memories").select("id, kind, body, person_ids, member_ids, happened_on, created_at").eq("family_id", familyId()).order("created_at", { ascending: false }).limit(2000),
        db.from("notes").select("title, body, tags").eq("family_id", familyId()),
        db.from("occasions").select("kind, title, date, ended").eq("family_id", familyId()),
      ]);
      if (m.error) throw new Error(m.error.message);
      const q = query?.trim();
      const memories = (m.data ?? [])
        .map((x) => ({ ...x, about: namesOf(book, x) }))
        .filter((x) => !kind || x.kind === kind)
        .filter((x) => !who || (who.member ? x.member_ids.includes(who.id) : x.person_ids.includes(who.id)))
        .filter((x) => !q || matches(`${x.body} ${x.about.join(" ")}`, q))
        .slice(0, limit ?? 50)
        .map((x) => ({ id: x.id, kind: x.kind, text: x.body, about: x.about, date: x.happened_on, saved_on: x.created_at.slice(0, 10) }));
      // The rest only when searching words: people, notes and dates that mention them.
      return text({
        memories,
        people: q ? book.people.filter((p) => matches(`${p.name} ${p.relation ?? ""} ${p.notes ?? ""}`, q)).map((p) => ({ name: p.name, relation: p.relation })) : undefined,
        notes: q ? (n.data ?? []).filter((x) => matches(`${x.title} ${x.body} ${x.tags.join(" ")}`, q)).map((x) => ({ title: x.title, body: x.body })) : undefined,
        family_tree: q
          ? {
              people: tree.people.filter((p) => matches([treeName(p), p.married_name, p.nickname, p.birth_place, p.death_place, p.occupation, p.notes].join(" "), q)).slice(0, 30).map((p) => ({ id: p.id, name: treeName(p), dates: lifespan(p) })),
              stories: tree.stories.filter((s) => matches(`${s.title ?? ""} ${s.body} ${s.period ?? ""}`, q)).slice(0, 20).map((s) => ({ title: s.title, text: s.body, told_by: s.told_by })),
            }
          : undefined,
        dates: q ? (o.data ?? []).filter((x) => matches(x.title, q)).map((x) => ({ kind: x.kind, who: x.title, date: x.date, no_longer_celebrated: x.ended || undefined })) : undefined,
      });
    },
  );

  server.registerTool(
    "get_person",
    {
      title: "Everything about one person",
      description:
        "Who someone is to the family and all we know about them: relation, parents and children, language to write in, tastes, gift ideas, what we already gave, moments, and their yearly dates (birthday, wedding) with how old next time. Use it before suggesting a gift or drafting a message. No name = the list of everyone, with ids. family_tree_id = the same person in the family tree.",
      inputSchema: z.object({ name: z.string().optional().describe("Name, first name or id; leave out for the list of people") }),
    },
    async ({ name }) => {
      const db = createAdminClient();
      const book = await loadPeopleBook();
      if (!name?.trim()) {
        return text({
          family: book.members.map((x) => x.name),
          people: book.people.map((p) => ({ id: p.id, name: p.name, relation: p.relation, circle: p.circle, family_tree_id: p.tree_person_id ?? undefined })),
        });
      }
      const who = lookupWho(book, name);
      const onlyInTree = who ? [] : [...book.tree.people.filter((p) => p.id === name.trim()), ...namesakes(book.tree.people, name)];
      if (onlyInTree.length) return text({ contact: false, candidates: candidates(book, [], onlyInTree), next: "Known only in the family tree: get_family_tree with the id says everything. To keep tastes or gift ideas about them, use remember with that id." });
      if (!who) throw new Error(`Nobody called "${name}" yet. People: ${book.people.map((p) => p.name).join(", ") || "none"}. Create them with set_person or remember.`);
      const [m, o] = await Promise.all([
        db.from("memories").select("id, kind, body, person_ids, member_ids, happened_on, created_at").eq("family_id", familyId()).contains(who.member ? "member_ids" : "person_ids", [who.id]),
        db.from("occasions").select("kind, title, date, ended, notes, person_ids").eq("family_id", familyId()),
      ]);
      if (m.error) throw new Error(m.error.message);
      const known = Object.fromEntries(
        byKind(m.data ?? []).map((g) => [
          g.kind.id,
          g.items.map((x) => ({ id: x.id, text: x.body, date: x.happened_on ?? undefined, also_about: namesOf(book, x).filter((n) => n !== who.name) })),
        ]),
      );
      const today = new Date(`${workToday()}T12:00:00`);
      const date = (d: string, kind: string, title: string, notes?: string | null) => {
        const { day, years } = nextAnniversary(d, today);
        return { kind, who: title, original_date: d, in_days: daysAway(day, today), years_next_time: years, notes: notes ?? undefined };
      };
      if (who.member) {
        const me = book.members.find((x) => x.id === who.id)!;
        return text({ name: me.name, in_the_family: true, birthday: me.birthdate ? date(me.birthdate, "birthday", me.name) : null, known });
      }
      const p = book.people.find((x) => x.id === who.id)!;
      return text({
        id: p.id,
        family_tree_id: p.tree_person_id ?? undefined,
        name: p.name,
        relation: p.relation,
        circle: p.circle,
        parents: p.parent_ids.map((id) => book.people.find((x) => x.id === id)?.name).filter(Boolean),
        children: book.people.filter((x) => x.parent_ids.includes(p.id)).map((x) => x.name),
        write_in: p.language,
        notes: p.notes,
        dates: occasionsOf(p, o.data ?? []).filter((x) => !x.ended).map((x) => date(x.date, x.kind, x.title, x.notes)),
        known,
      });
    },
  );

  server.registerTool(
    "set_person",
    {
      title: "Add or update a person",
      description:
        "Create a contact around the family, or change what we know about who they are: how we know them (in the family's words), their circle, their parents (for a friend's child), the language to write to them in, free notes. Give id (safest; from get_person, or a family tree id: that person then becomes a contact linked to the tree) or name. Only the fields you pass change. When the name is unclear, or is someone's in the family tree, nothing is saved and the answer lists the candidates with their ids: call again with the right id, or with new: true for someone else. Tastes and gift ideas go in remember, not here. Relatives' ancestors, dates and stories go in update_family_tree.",
      inputSchema: z.object({
        id: z.string().uuid().optional().describe("Contact id or family tree id; replaces name"),
        name: z.string().min(1).max(120).optional().describe("Needed without an id"),
        new: z.boolean().optional().describe("true = really someone else, although a contact or someone in the tree has a similar name"),
        tree_person: z.string().uuid().optional().describe("Family tree id of this same person, to link an existing contact to the tree"),
        new_name: z.string().min(1).max(120).optional().describe("Rename, e.g. to add a family name"),
        relation: z.string().max(200).optional().describe("e.g. \"Guillaume's best man\", \"Charlie's friend from preschool\""),
        circle: z.enum(CIRCLE_IDS).optional().describe("relative, friend, child (a friend's or relative's kid) or other"),
        parents: z.array(z.string()).max(4).optional().describe("For a child: their parents' names or ids (created if new)"),
        language: z.string().max(40).optional().describe("Language to write to them in"),
        notes: z.string().max(4000).optional(),
      }),
    },
    async ({ id, name, new: isNew, tree_person, new_name, relation, circle, parents, language, notes }) => {
      const book = await loadPeopleBook();
      const key = id ?? name?.trim();
      if (!key) throw new Error("Give an id or a name.");
      if (id && isNew) throw new Error("new: true is for a name, not for an id.");
      const member = book.members.find((x) => x.id === key || fold(x.name) === fold(key)) ?? memberInTree(book, key) ?? (tree_person ? memberInTree(book, tree_person) : undefined);
      if (member && !isNew) throw new Error(`${member.name} is a family member: their profile is in the app's family settings. Use remember for what to know about them.`);

      // Who is meant. A name settles it only when it is a contact's whole name, or one word of a single contact's.
      let hit: BookPerson | undefined;
      let inTree: TreePerson | undefined;
      let namesake: TreePerson[] = [];
      if (id) {
        hit = book.people.find((p) => p.id === id || p.tree_person_id === id);
        inTree = hit ? undefined : book.tree.people.find((p) => p.id === id);
        if (!hit && !inTree) throw new Error("Nobody has this id, among the contacts or in the family tree.");
        // Probably the same person, saved before the two could be linked.
        const twin = inTree && !new_name ? book.people.filter((p) => !p.tree_person_id && namesakes([inTree!], p.name).length > 0) : [];
        if (twin.length)
          return text({ saved: false, candidates: candidates(book, twin, []), next: `Nothing was saved. If this contact is the same person, call again with its id and tree_person ${id}. Otherwise pass new_name to create a separate contact under a name that tells them apart.` });
      } else if (!isNew) {
        const n = fold(key);
        const exact = book.people.filter((p) => fold(p.name) === n);
        const word = book.people.filter((p) => n.split(/\s+/).every((w) => fold(p.name).split(/\s+/).includes(w)));
        const near = exact.length ? exact : word.length ? word : book.people.filter((p) => fold(p.name).includes(n));
        namesake = namesakes(book.tree.people, key);
        hit = exact[0] ?? (word.length === 1 ? word[0] : undefined) ?? (near.length ? undefined : contactInTree(book, key));
        if (!hit && (near.length || namesake.length)) return text({ saved: false, candidates: candidates(book, near, namesake), next: ASK_WHO });
      }

      const link = tree_person ? book.tree.people.find((p) => p.id === tree_person) : undefined;
      if (tree_person && !link) throw new Error("tree_person isn't anyone's id in the family tree.");
      const taken = link && book.people.find((p) => p.tree_person_id === link.id && p.id !== hit?.id);
      if (taken) throw new Error(`${treeName(link)} is already linked to the contact ${taken.name} (id ${taken.id}).`);
      if (new_name && book.people.some((p) => p.id !== hit?.id && fold(p.name) === fold(new_name))) throw new Error(`There is already a contact called "${new_name}". Nothing was saved.`);
      const ask = parents && unclear(book, parents);
      if (ask) return ask;

      const created: string[] = [];
      const fields: Partial<BookPerson> = {};
      if (new_name !== undefined) fields.name = new_name.trim();
      if (relation !== undefined) fields.relation = relation.trim() || null;
      if (circle !== undefined) fields.circle = circle;
      if (language !== undefined) fields.language = language.trim() || null;
      if (notes !== undefined) fields.notes = notes.trim() || null;
      if (link) fields.tree_person_id = link.id;
      if (parents !== undefined) fields.parent_ids = (await resolveWho(book, parents, created, true)).person_ids;
      let saved: BookPerson;
      if (hit) {
        const { error } = await createAdminClient().from("people").update({ ...fields, updated_at: new Date().toISOString() }).eq("id", hit.id).eq("family_id", familyId());
        if (error) throw new Error(error.message);
        saved = { ...hit, ...fields };
      } else if (inTree) saved = await contactFromTree(book, inTree, fields);
      else saved = await insertContact(book, { circle: link ? "relative" : parents?.length ? "child" : "friend", ...fields, name: fields.name ?? key });
      const unlinked = hit && !saved.tree_person_id && namesake.length > 0;
      return text({
        [hit ? "updated" : "created"]: saved.name,
        id: saved.id,
        family_tree_id: saved.tree_person_id ?? undefined,
        new_people: created.length ? created : undefined,
        same_name_in_tree: unlinked ? { people: candidates(book, [], namesake), next: "If it is the same person, link them: set_person with this contact's id and tree_person." } : undefined,
      });
    },
  );

  server.registerTool(
    "delete_person",
    {
      title: "Delete a contact",
      description:
        "Delete a contact created by mistake or no longer wanted, by its contact id (from get_person). Only when asked. Two steps: a first call without confirm deletes nothing and says what would go (the contact, and the memories about nobody else) and what stays; show that to the user, and call again with confirm: true only after they said yes. The family tree is never touched: neither the person there nor their stories (for that, fix_family_tree).",
      inputSchema: z.object({
        id: z.string().uuid().describe("The contact's id, not a family tree id"),
        confirm: z.boolean().optional().describe("true only once the user has seen the preview and agreed"),
      }),
    },
    async ({ id, confirm }) => {
      const db = createAdminClient();
      const book = await loadPeopleBook();
      const p = book.people.find((x) => x.id === id);
      if (!p) {
        if (book.tree.people.some((x) => x.id === id)) throw new Error("This id is someone in the family tree, not a contact. Nothing was deleted.");
        if (book.members.some((x) => x.id === id)) throw new Error("This is a family member, not a contact. Nothing was deleted.");
        throw new Error("No contact with this id.");
      }
      const [m, o] = await Promise.all([
        db.from("memories").select("id, body, person_ids, member_ids").eq("family_id", familyId()).contains("person_ids", [id]),
        db.from("occasions").select("id, title, person_ids").eq("family_id", familyId()).contains("person_ids", [id]),
      ]);
      if (m.error ?? o.error) throw new Error((m.error ?? o.error)!.message);
      const without = (ids: string[]) => ids.filter((x) => x !== id);
      const own = (m.data ?? []).filter((x) => !without(x.person_ids).length && !x.member_ids.length);
      const shared = (m.data ?? []).filter((x) => !own.includes(x));
      const kids = book.people.filter((x) => x.parent_ids.includes(id));
      const stays = {
        memories_shared_with_others: shared.map((x) => x.body),
        dates: (o.data ?? []).map((x) => x.title),
        children: kids.map((x) => x.name),
        family_tree: p.tree_person_id ? "The person in the family tree and their stories stay as they are." : undefined,
      };
      if (!confirm)
        return text({ deleted: false, would_delete: { contact: p.name, relation: p.relation, notes: p.notes, memories: own.map((x) => x.body) }, stays, next: "Show this to the user. Only if they agree, call again with confirm: true." });

      const run = async (q: PromiseLike<{ error: { message: string } | null }>) => {
        const { error } = await q;
        if (error) throw new Error(`${error.message}. The contact may be only partly deleted: call get_person to see.`);
      };
      // What others share is untied first, the contact's own memories go last: a failure on the way loses nothing.
      for (const x of shared) await run(db.from("memories").update({ person_ids: without(x.person_ids) }).eq("id", x.id).eq("family_id", familyId()));
      for (const x of o.data ?? []) await run(db.from("occasions").update({ person_ids: without(x.person_ids) }).eq("id", x.id).eq("family_id", familyId()));
      for (const x of kids) await run(db.from("people").update({ parent_ids: without(x.parent_ids) }).eq("id", x.id).eq("family_id", familyId()));
      await run(db.from("people").delete().eq("id", id).eq("family_id", familyId()));
      if (own.length) await run(db.from("memories").delete().eq("family_id", familyId()).in("id", own.map((x) => x.id)));
      return text({ deleted: p.name, memories_deleted: own.length, stays });
    },
  );

  server.registerTool(
    "update_memory",
    {
      title: "Correct or remove a memory",
      description: "Change the text, kind or date of something remembered, or remove it when it is wrong or no longer true (only when asked). The id comes from recall or get_person.",
      inputSchema: z.object({
        id: z.string().uuid(),
        text: z.string().min(1).max(2000).optional(),
        kind: z.enum(MEMORY_KIND_IDS).optional(),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        remove: z.boolean().optional(),
      }),
    },
    async ({ id, text: body, kind, date, remove }) => {
      const db = createAdminClient();
      const q = remove
        ? db.from("memories").delete().eq("id", id).eq("family_id", familyId()).select("body")
        : db.from("memories").update({ ...(body ? { body: body.trim() } : {}), ...(kind ? { kind } : {}), ...(date ? { happened_on: date } : {}) }).eq("id", id).eq("family_id", familyId()).select("body");
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      if (!data?.length) throw new Error("No memory with this id in the family.");
      return text(remove ? `Removed: "${data[0].body}"` : `Now: "${data[0].body}"`);
    },
  );

  // ---- Family tree: who is whose, and the stories we were told

  server.registerTool(
    "get_family_tree",
    {
      title: "Read the family tree",
      description:
        "The family tree. No name = everyone (id, name, dates, parents, partners) and to_ask: what is still missing, closest generations first, to lead an interview. With a name (or id) = everything about that person: places, job, relatives, stories and who told them, and the photos they are in (captions and who else; get_tree_photos to see them). Read it before update_family_tree. With line = only the direct line (a root, their parents, grandparents…; no brothers, sisters, uncles or cousins), by generation: how many are known out of how many (2, 4, 8, 16…), Sosa numbers (root 1, father 2n, mother 2n + 1) and the empty places. With interviewee = at most 5 people to ask that person about: their own ancestors and their husband's or wife's, closest first.",
      inputSchema: z.object({
        name: z.string().optional().describe("Name or id; leave out for the whole tree"),
        line: z.boolean().optional().describe("true = the direct line instead of the whole tree"),
        root: z.string().optional().describe("With line: whose ancestors, name or id. Default: name, else the user"),
        side: z.enum(["father", "mother"]).optional().describe("With line: only the root's father's side, or mother's"),
        through: z.string().optional().describe("With line: only this ancestor of the root and their own ancestors, name or id"),
        include_adoptive: z.boolean().optional().describe("With line: adoptive parents fill the places left by unknown birth parents. Default: birth links only"),
        interviewee: z.string().optional().describe("Who is being interviewed, name or id: to_ask is then about their side of the family"),
        collaterals: z.boolean().optional().describe("With interviewee or line: to_ask also covers brothers, sisters, uncles, cousins. Only when asked for"),
      }),
    },
    async ({ name, line, root, side, through, include_adoptive, interviewee, collaterals }) => {
      const tree = await loadTree(createAdminClient(), familyId());
      if (side && through) throw new Error("Pass side or through, not both.");
      const asked = interviewee?.trim() ? findOne(tree, interviewee) : null;
      const ix = indexTree(tree);
      const brief = (p: (typeof tree.people)[number]) => ({ id: p.id, name: treeName(p), dates: lifespan(p) || undefined });
      const speaker = await speakerInTree(tree);
      if (tree.people.length && (line || root || side || through)) {
        const who = root?.trim() || name?.trim();
        const rootId = who ? findOne(tree, who).id : speaker;
        if (!rootId) throw new Error("You aren't in the tree yet: pass root, the name or id of the person to start from.");
        const read = readLine(tree, rootId, { side, through, adoptive: include_adoptive });
        const above = read.from ? read.generations[0].people.map((p) => p.id) : [rootId];
        return text({
          ...read,
          interviewee: asked ? treeName(asked) : undefined,
          to_ask: lineAsk(interviewQuestions(tree, asked ? interviewStarts(tree, asked.id) : above, { collaterals })),
        });
      }
      if (name?.trim()) {
        const p = findOne(tree, name);
        const { id, photo_path, member_id, ...facts } = p;
        const album = await createAdminClient().from("tree_photos").select("id, kind, title, person_ids, caption, taken, place").eq("family_id", familyId()).contains("person_ids", [id]);
        const withImage = new Set((await createAdminClient().from("tree_photo_files").select("photo_id").eq("family_id", familyId())).data?.map((f) => f.photo_id));
        return text({
          id,
          ...Object.fromEntries(Object.entries(facts).filter(([k, v]) => k !== "created_at" && v !== null && v !== false)),
          family_member: !!member_id || undefined,
          has_photo: !!photo_path || undefined,
          to_the_speaker: speaker ? kinship(ix, id, speaker) ?? undefined : undefined,
          parents: ix.parents(id).map(brief),
          step_parents: ix.stepParents(id).map(brief),
          brothers_and_sisters: ix.siblings(id).map(brief),
          partners: ix.partners(id).map((x) => {
            const u = ix.unionOf(id, x.id);
            return { ...brief(x), ...(u ? { kind: u.kind, since: u.start_date ?? undefined, place: u.place ?? undefined, ended: u.ended || undefined, end: u.end_date ?? undefined } : {}) };
          }),
          children: ix.children(id).map(brief),
          stories: tree.stories
            .filter((s) => s.person_ids.includes(id))
            .map((s) => ({ id: s.id, title: s.title ?? undefined, text: s.body, period: s.period ?? undefined, told_by: s.told_by ?? undefined, told_on: s.told_on ?? undefined })),
          photos: album.data?.length
            ? album.data.map((x) => ({ id: x.id, title: x.title ?? undefined, kind: x.kind === "document" ? "document" : undefined, has_image: withImage.has(x.id), caption: x.caption ?? undefined, taken: x.taken ?? undefined, place: x.place ?? undefined, with: x.person_ids.filter((y: string) => y !== id && ix.byId.has(y)).map((y: string) => treeName(ix.byId.get(y)!)) }))
            : undefined,
          still_to_ask: questions(tree).find((q) => q.person.id === id)?.gaps,
        });
      }
      if (!tree.people.length) return text("The tree is empty. The first update_family_tree also adds the family's own members (kids under their parents). Start from the speaker: their parents, then the grandparents.");
      const ask = questions(tree);
      const interview = asked ? lineAsk(interviewQuestions(tree, interviewStarts(tree, asked.id), { collaterals })) : null;
      return text({
        people: tree.people.map((p) => ({
          ...brief(p),
          married_name: p.married_name ?? undefined,
          nickname: p.nickname ?? undefined,
          sex: p.sex ?? undefined,
          to_the_speaker: speaker ? kinship(ix, p.id, speaker) ?? undefined : undefined,
          parents: ix.parents(p.id).map((x) => x.id),
          partners: ix.partners(p.id).map((x) => x.id),
          stories: tree.stories.filter((s) => s.person_ids.includes(p.id)).length || undefined,
        })),
        speaker_id: speaker ?? undefined,
        interviewee: asked ? treeName(asked) : undefined,
        to_ask: interview ?? ask.slice(0, 25).map((q) => ({ id: q.person.id, who: treeName(q.person), to_check: q.check ?? undefined, missing: q.gaps })),
        to_ask_total: interview ? undefined : ask.length,
      });
    },
  );

  server.registerTool(
    "update_family_tree",
    {
      title: "Add to the family tree",
      description:
        "Save what was just told about the family: people (created, or completed when the name or id is known; only the fields passed change), who their parents, children, brothers and sisters are, couples, and stories. Everything in one call; all or nothing. Names in parents / children / siblings / about that nobody has are created. Dates: 1932, 1932-05, 1932-05-14, ~1932 (about), <1932 (before), >1932 (after). An ambiguous name is refused with the candidates' ids. The answer lists who was created, who was matched, and what looks odd.",
      inputSchema: z.object({
        people: z
          .array(
            z.object({
              name: z.string().min(1).max(200).describe("Who: the id from get_family_tree (safest for someone already there), or first name + birth surname"),
              ref: z.string().max(40).optional().describe("Short handle to point at this person elsewhere in this call, e.g. for namesakes"),
              new: z.boolean().optional().describe("true = someone new even though the name exists (a grandson named after his grandfather)"),
              first_names: z.string().max(120).optional(),
              last_name: z.string().max(120).optional().describe("Surname at birth (maiden name)"),
              married_name: z.string().max(120).optional().describe("Surname taken by marriage"),
              nickname: z.string().max(80).optional(),
              sex: z.enum(["f", "m"]).optional(),
              birth: z.string().max(40).optional(),
              birth_place: z.string().max(200).optional().describe("Town, country"),
              death: z.string().max(40).optional(),
              death_place: z.string().max(200).optional(),
              deceased: z.boolean().optional().describe("Has died, when the date is not known"),
              occupation: z.string().max(200).optional(),
              notes: z.string().max(4000).optional().describe("Short facts that fit nowhere else, added to the notes already there (see notes_mode). Anecdotes go in stories."),
              notes_mode: z.enum(["add", "replace", "clear"]).optional().describe("add (default); replace = notes becomes the whole text, to correct or shorten (read the current notes first); clear = empty them, without notes. An empty notes alone changes nothing."),
              to_check: z.string().max(1000).optional().describe("What is uncertain or left to ask; replaces the previous one, '' once settled"),
              parents: z.array(z.string().min(1)).max(4).optional().describe("Their parents' names, ids or refs"),
              parent_kind: z.enum(PARENT_KINDS).optional().describe("birth (default), adoptive or step; applies to the parents and children given here"),
              children: z.array(z.string().min(1)).max(25).optional(),
              siblings: z.array(z.string().min(1)).max(25).optional().describe("Brothers and sisters with the same parents, even when the parents aren't known yet. Half-siblings: give the shared parent in parents instead."),
            }),
          )
          .max(60)
          .optional(),
        couples: z
          .array(
            z.object({
              a: z.string().min(1),
              b: z.string().min(1),
              kind: z.enum(UNION_KINDS).optional().describe("married (default) or partners"),
              start: z.string().max(40).optional().describe("Wedding date, or since when"),
              place: z.string().max(200).optional(),
              ended: z.boolean().optional().describe("Divorced or separated (not for a death)"),
              end: z.string().max(40).optional(),
            }),
          )
          .max(40)
          .optional(),
        stories: z
          .array(
            z.object({
              about: z.array(z.string().min(1)).min(1).max(20).describe("Names, ids or refs of who it is about"),
              text: z.string().min(1).max(10000).describe("The story, close to the words used"),
              title: z.string().max(200).optional(),
              period: z.string().max(120).optional().describe("When it happened, in words: 'during the war', 'summer 1954'"),
              told_by: z.string().max(120).optional(),
            }),
          )
          .max(40)
          .optional(),
        told_by: z.string().max(120).optional().describe("Who told all this (the person interviewed), for the stories; also who next_to_ask is for when that name is only one person's"),
        interviewee: z.string().max(200).optional().describe("Who is being interviewed, name or id: next_to_ask is then about their ancestors and their husband's or wife's"),
        collaterals: z.boolean().optional().describe("next_to_ask also covers brothers, sisters, uncles, cousins. Only when asked for"),
      }),
    },
    async ({ interviewee, collaterals, ...input }) => {
      const db = createAdminClient();
      const [tree, members] = await Promise.all([loadTree(db, familyId()), treeMembers()]);
      const r = applyInput(tree, input, members, workToday());
      await saveTree(db, familyId(), r.diff, createdBy());
      // Everything is saved by now: an unclear name here only means more general questions.
      const asked = findInTree(r.after.people, interviewee ?? input.told_by ?? "");
      const who = asked && "hit" in asked ? asked.hit : null;
      return text({
        created: r.created,
        updated: r.updated,
        matched: Object.keys(r.matched).length ? r.matched : undefined,
        links_added: r.diff.links.length || undefined,
        couples_saved: r.diff.unions.length || undefined,
        stories_saved: r.diff.stories.length || undefined,
        odd: r.odd.length ? r.odd : undefined,
        maybe_same: r.maybeSame.length ? { pairs: r.maybeSame, next: "Ask; if it is the same person, fix_family_tree with action merge." } : undefined,
        interviewee: who ? treeName(who) : undefined,
        interviewee_unclear: !who && (interviewee || input.told_by) ? "next_to_ask covers the whole family: pass interviewee with the id of the person interviewed." : undefined,
        next_to_ask: who ? lineAsk(interviewQuestions(r.after, interviewStarts(r.after, who.id), { collaterals })) : questions(r.after).slice(0, 5).map((q) => ({ who: treeName(q.person), id: q.person.id, to_check: q.check ?? undefined, missing: q.gaps })),
      });
    },
  );

  server.registerTool(
    "fix_family_tree",
    {
      title: "Correct the family tree",
      description:
        "Repair the tree, only when asked or agreed: merge two entries of the same person (person is kept, other goes), remove_parent (person is no longer the child of other), remove_couple, remove_person (their links go too), edit_story or remove_story (story_id from get_family_tree with a name). To correct a fact such as a date, use update_family_tree instead.",
      inputSchema: z.object({
        action: z.enum(["merge", "remove_parent", "remove_couple", "remove_person", "edit_story", "remove_story"]),
        person: z.string().optional().describe("Name or id"),
        other: z.string().optional().describe("Name or id: the duplicate to drop, the parent, or the partner"),
        story_id: z.string().uuid().optional(),
        text: z.string().min(1).max(10000).optional().describe("edit_story: the whole new text"),
      }),
    },
    async ({ action, person, other, story_id, text: body }) => {
      const db = createAdminClient();
      const before = await loadTree(db, familyId());
      const d = cloneTree(before);
      const need = (name: string | undefined, what: string) => {
        if (!name) throw new Error(`${action} needs ${what}.`);
        return findOne(d, name);
      };
      let done: string;
      let merged: { keep: string; drop: string } | null = null;
      if (action === "edit_story" || action === "remove_story") {
        const s = d.stories.find((x) => x.id === story_id);
        if (!s) throw new Error("No story with this id in the family tree.");
        if (action === "edit_story") {
          if (!body?.trim()) throw new Error("edit_story needs text.");
          s.body = body.trim();
        } else d.stories = d.stories.filter((x) => x !== s);
        done = action === "edit_story" ? "Story corrected." : `Removed the story "${s.title ?? s.body.slice(0, 60)}".`;
      } else {
        const a = need(person, "person");
        const name = treeName(a);
        if (action === "remove_person") {
          removePerson(d, a.id);
          done = `Removed ${name} from the tree.`;
        } else {
          const b = need(other, "other");
          if (action === "merge") {
            mergePeople(d, a.id, b.id);
            merged = { keep: a.id, drop: b.id };
            done = `Merged into one entry: ${treeName(a)} (id ${a.id}).`;
          } else if (action === "remove_parent") {
            const n = d.parents.length;
            d.parents = d.parents.filter((l) => !(l.child_id === a.id && l.parent_id === b.id));
            if (d.parents.length === n) throw new Error(`${treeName(b)} isn't recorded as a parent of ${name}.`);
            done = `${treeName(b)} is no longer a parent of ${name}.`;
          } else {
            const u = indexTree(d).unionOf(a.id, b.id);
            if (!u) throw new Error(`No couple recorded for ${name} and ${treeName(b)} (they may show together because they have a child).`);
            d.unions = d.unions.filter((x) => x !== u);
            done = `${name} and ${treeName(b)} are no longer a couple in the tree.`;
          }
        }
      }
      if (merged) {
        // The contact linked to the entry that goes follows the one that stays, unless that one has its own.
        const { data } = await db.from("people").select("id, tree_person_id").eq("family_id", familyId()).in("tree_person_id", [merged.keep, merged.drop]);
        const follows = (data ?? []).length === 1 && data![0].tree_person_id === merged.drop ? data![0] : null;
        // So do the tags on photos.
        const album = await db.from("tree_photos").select("id, person_ids").eq("family_id", familyId()).contains("person_ids", [merged.drop]);
        for (const x of album.data ?? [])
          await db.from("tree_photos").update({ person_ids: [...new Set(x.person_ids.map((y: string) => (y === merged!.drop ? merged!.keep : y)))] }).eq("id", x.id).eq("family_id", familyId());
        if (follows) await db.from("people").update({ tree_person_id: merged.keep }).eq("id", follows.id).eq("family_id", familyId());
      }
      await saveTree(db, familyId(), diffTree(before, d), createdBy());
      return text(done);
    },
  );

  server.registerTool(
    "add_tree_photo",
    {
      title: "Add a photo or document to the family tree",
      description:
        "Add a photo or a scanned document (letter, family booklet, certificate) the user shows or mentions to the family tree's album, tagged with everyone in it: it shows on each of their pages and under the stories it illustrates. A picture can't travel inside this call: it saves what is known and answers with how to send the file, which you then do yourself at once if you have the file and a shell; otherwise the entry waits for its image in the app. One call per photo; the pages of one document = one call with kind document and pages, never one entry per page. Only tag who the user named: never recognise a face yourself; not sure who is who → ask first. The date is the scene's, never the file's: these are photos of old prints.",
      inputSchema: z.object({
        people: z.array(z.string().min(1)).max(60).default([]).describe("Names or ids of the people in the photo, or whom the document is about; empty = not known yet"),
        title: z.string().max(200).optional().describe("A few words: Wedding of Odette and Henri"),
        kind: z.enum(["photo", "document"]).default("photo"),
        pages: z.number().int().min(1).max(100).default(1).describe("How many images: the pages of one document"),
        caption: z.string().max(1000).optional().describe("What is happening and who is where, in the user's words"),
        taken: z.string().max(40).optional().describe("When: 1932, 1932-05-14, ~1932 (about), <1932, >1932"),
        place: z.string().max(200).optional(),
        source: z.string().max(300).optional().describe("Where it comes from: Odette's album, departmental archives"),
        stories: z.array(z.string().min(1)).max(20).default([]).describe("Stories it illustrates: ids or exact titles"),
        portrait: z.boolean().default(false).describe("Also use it as the portrait of the one person in it"),
      }),
    },
    async ({ people = [], title, kind = "photo", pages = 1, caption, taken, place, source, stories = [], portrait = false }) => {
      const db = createAdminClient();
      const tree = await loadTree(db, familyId());
      const who = [...new Set(people.map((n) => findOne(tree, n).id))];
      if (portrait && who.length !== 1) throw new Error("portrait needs exactly one person in people.");
      const own = (x?: string) => x?.trim() || null;
      const upload_key = newPhotoKey();
      const { data, error } = await db
        .from("tree_photos")
        .insert({ family_id: familyId(), person_ids: who, story_ids: [...new Set(stories.map((x) => findStory(tree, x)))], title: own(title), kind, caption: own(caption), taken: photoDate(taken), place: own(place), source: own(source), as_portrait: portrait, upload_key, created_by: createdBy() })
        .select("id")
        .single();
      if (error) throw new Error(error.message);
      return text({ photo_id: data.id, status: "saved, waiting for its image", in_it: taggedNames(tree, who), ...sendPhoto(data.id, upload_key, pages) });
    },
  );

  server.registerTool(
    "get_tree_photos",
    {
      title: "Photos of the family tree",
      description: "The photos and documents in the family tree's album: who is in them, title, caption, date, place, source, stories, whether the image is there (has_image), and links to see each page (valid 10 minutes). Filter on a person, on those with nobody tagged yet (untagged), or on those still waiting for their image (waiting). Newest first.",
      inputSchema: z.object({ person: z.string().optional().describe("Name or id"), untagged: z.boolean().default(false), waiting: z.boolean().default(false), limit: z.number().int().min(1).max(50).default(20) }),
    },
    async ({ person, untagged = false, waiting = false, limit = 20 }) => {
      const db = createAdminClient();
      const tree = await loadTree(db, familyId());
      let q = db.from("tree_photos").select("id, person_ids, story_ids, kind, title, caption, taken, place, source, created_at").eq("family_id", familyId()).order("created_at", { ascending: false });
      if (person) q = q.contains("person_ids", [findOne(tree, person).id]);
      const [{ data, error }, files] = await Promise.all([q, db.from("tree_photo_files").select("photo_id, screen_path").eq("family_id", familyId()).order("position")]);
      if (error ?? files.error) throw new Error((error ?? files.error)!.message);
      const pagesOf = (id: string) => files.data!.filter((f) => f.photo_id === id);
      const all = (data ?? []).filter((x) => (!untagged || !x.person_ids.length) && (!waiting || !pagesOf(x.id).length));
      const shown = all.slice(0, limit);
      const paths = shown.flatMap((x) => pagesOf(x.id).map((f) => f.screen_path));
      const links = new Map(paths.length ? (await db.storage.from("tree").createSignedUrls(paths, 600)).data?.map((l) => [l.path, l.signedUrl]) : []);
      return text({
        total: all.length,
        photos: shown.map((x) => {
          const pages = pagesOf(x.id);
          return {
            id: x.id,
            kind: x.kind,
            title: x.title ?? undefined,
            in_it: taggedNames(tree, x.person_ids),
            caption: x.caption ?? undefined,
            taken: x.taken ?? undefined,
            place: x.place ?? undefined,
            source: x.source ?? undefined,
            stories: x.story_ids?.length ? tree.stories.filter((s) => x.story_ids.includes(s.id)).map((s) => ({ id: s.id, title: s.title ?? s.body.slice(0, 60) })) : undefined,
            added: x.created_at.slice(0, 10),
            has_image: pages.length > 0,
            pages: pages.length > 1 ? pages.length : undefined,
            see: pages.flatMap((f) => links.get(f.screen_path) ?? []),
          };
        }),
      });
    },
  );

  server.registerTool(
    "update_tree_photo",
    {
      title: "Correct a photo of the family tree",
      description: "Correct a photo or document of the family tree (id from get_tree_photos or add_tree_photo): who is in it, the stories it illustrates, title, caption, date, place, source, kind. Only what you pass changes; an empty text empties that field. Only tag who the user named. new_link = how to send the image of one still waiting for it. portrait = make it the portrait of the one person in it. To remove a photo: delete_tree_photo.",
      inputSchema: z.object({
        id: z.string().uuid(),
        add_people: z.array(z.string().min(1)).max(60).default([]).describe("Names or ids"),
        remove_people: z.array(z.string().min(1)).max(60).default([]).describe("Names or ids"),
        add_stories: z.array(z.string().min(1)).max(20).default([]).describe("Ids or exact titles"),
        remove_stories: z.array(z.string().min(1)).max(20).default([]).describe("Ids or exact titles"),
        title: z.string().max(200).optional(),
        kind: z.enum(["photo", "document"]).optional(),
        caption: z.string().max(1000).optional(),
        taken: z.string().max(40).optional(),
        place: z.string().max(200).optional(),
        source: z.string().max(300).optional(),
        portrait: z.boolean().default(false),
        new_link: z.boolean().default(false),
        pages: z.number().int().min(1).max(100).default(1).describe("With new_link: how many images the document has in all"),
      }),
    },
    async ({ id, add_people = [], remove_people = [], add_stories = [], remove_stories = [], title, kind, caption, taken, place, source, portrait = false, new_link = false, pages = 1 }) => {
      const db = createAdminClient();
      const tree = await loadTree(db, familyId());
      const { data: photo } = await db.from("tree_photos").select("person_ids, story_ids, upload_key").eq("family_id", familyId()).eq("id", id).maybeSingle();
      if (!photo) throw new Error("No photo with this id in the family tree.");
      const mix = (now: string[], add: string[], out: string[]) => [...new Set([...now, ...add])].filter((x) => !out.includes(x));
      const person_ids = mix(photo.person_ids, add_people.map((n) => findOne(tree, n).id), remove_people.map((n) => findOne(tree, n).id));
      const story_ids = mix(photo.story_ids ?? [], add_stories.map((x) => findStory(tree, x)), remove_stories.map((x) => findStory(tree, x)));
      const { data: files, error: unread } = await db.from("tree_photo_files").select("screen_path").eq("family_id", familyId()).eq("photo_id", id).order("position");
      if (unread) throw new Error(unread.message);
      // Checked before anything is written.
      if (new_link && files.length && !photo.upload_key) throw new Error("This photo already has its image. More pages are added in the app: the photo → Pages.");
      if (portrait && !files.length) throw new Error("This photo has no image yet.");
      if (portrait && person_ids.length !== 1) throw new Error("portrait needs exactly one person in the photo. For a face in a group, the user frames it in the app: the person's page → their portrait.");
      const upload_key = new_link ? newPhotoKey() : undefined;
      const texts = Object.fromEntries(Object.entries({ title, caption, place, source }).flatMap(([k, v]) => (v === undefined ? [] : [[k, v.trim() || null]])));
      const { error } = await db
        .from("tree_photos")
        .update({ person_ids, story_ids, ...texts, ...(kind && { kind }), ...(taken !== undefined && { taken: photoDate(taken) }), ...(upload_key && { upload_key }) })
        .eq("family_id", familyId())
        .eq("id", id);
      if (error) throw new Error(error.message);
      if (portrait) {
        const { data, error } = await db.storage.from("tree").download(files[0].screen_path);
        if (error) throw new Error(`The rest is saved, but not the portrait: ${error.message}`);
        await setPortrait(db, familyId(), person_ids[0], Buffer.from(await data.arrayBuffer()));
      }
      return text({ saved: true, in_it: taggedNames(tree, person_ids), ...(upload_key && sendPhoto(id, upload_key, pages)) });
    },
  );

  server.registerTool(
    "delete_tree_photo",
    {
      title: "Delete a photo of the family tree",
      description: "Delete a photo or document of the family tree with all its images, for good. Only when asked. Two steps: a first call without confirm deletes nothing and says what would go; show that to the user, and call again with confirm: true only after they said yes. The people, their portraits and the stories stay. To only take someone out of a photo: update_tree_photo.",
      inputSchema: z.object({ id: z.string().uuid(), confirm: z.boolean().optional().describe("true only once the user has seen the preview and agreed") }),
    },
    async ({ id, confirm }) => {
      const db = createAdminClient();
      const { data: photo } = await db.from("tree_photos").select("title, caption, taken, person_ids").eq("family_id", familyId()).eq("id", id).maybeSingle();
      if (!photo) throw new Error("No photo with this id in the family tree.");
      const { data: files, error: unread } = await db.from("tree_photo_files").select("original_path, screen_path, thumb_path").eq("family_id", familyId()).eq("photo_id", id);
      if (unread) throw new Error(unread.message);
      const what = { title: photo.title ?? undefined, caption: photo.caption ?? undefined, taken: photo.taken ?? undefined, in_it: taggedNames(await loadTree(db, familyId()), photo.person_ids), images: files.length };
      if (!confirm) return text({ deleted: false, would_delete: what, next: "Show this to the user. Only if they agree, call again with confirm: true." });
      const { error } = await db.from("tree_photos").delete().eq("family_id", familyId()).eq("id", id);
      if (error) throw new Error(error.message);
      if (files.length) await db.storage.from("tree").remove(files.flatMap((f) => [f.original_path, f.screen_path, f.thumb_path].filter((x) => x !== null)));
      return text({ deleted: true, was: what });
    },
  );

  server.registerTool(
    "get_notes",
    {
      title: "Family notes",
      description: "Search the family brain: pickup rules, addresses, allergies, contacts, sizes, codes.",
      inputSchema: z.object({ query: z.string().optional() }),
    },
    async ({ query }) => {
      const { data, error } = await createAdminClient()
        .from("notes")
        .select("title, body, tags, pinned, updated_at")
        .eq("family_id", familyId())
        .order("pinned", { ascending: false })
        .order("updated_at", { ascending: false });
      if (error) throw new Error(error.message);
      const needle = query?.trim().toLowerCase();
      return text(needle ? (data ?? []).filter((n) => `${n.title} ${n.body} ${n.tags.join(" ")}`.toLowerCase().includes(needle)) : data);
    },
  );

  server.registerTool(
    "add_note",
    {
      title: "Add a family note",
      description: "Save a fact worth remembering (e.g. kindergarten address, a doctor's number).",
      inputSchema: z.object({
        title: z.string().min(1),
        body: z.string(),
        tags: z.array(z.string()).optional(),
        pinned: z.boolean().optional(),
      }),
    },
    async (n) => {
      const { error } = await createAdminClient()
        .from("notes")
        .insert({ ...n, tags: (n.tags ?? []).map((t) => t.toLowerCase()), family_id: familyId(), created_by: createdBy() });
      if (error) throw new Error(error.message);
      return text(`Saved note "${n.title}".`);
    },
  );

  server.registerTool(
    "dinner_ideas",
    {
      title: "Dinner ideas",
      description:
        "Recipes to suggest for a meal, ranked by favourites, kid-friendliness and how many ingredients were bought in the last 10 days or are already on the shopping list.",
      inputSchema: z.object({
        max_minutes: z.number().int().optional().describe("Only recipes that take at most this long"),
        kid_friendly_only: z.boolean().optional(),
      }),
    },
    async ({ max_minutes, kid_friendly_only }) => {
      const db = createAdminClient();
      const since = new Date(Date.now() - 10 * 86400000).toISOString();
      const weekAgo = utcToStockholm(new Date(Date.now() - 7 * 86400000).toISOString()).slice(0, 10);
      const [{ data: recipes, error }, { data: bought }, { data: listed }, { data: eaten }] = await Promise.all([
        db.from("recipes").select("id, title, description, ingredients, tags, prep_minutes, favorite, kid_friendly").eq("family_id", familyId()),
        db.from("purchases").select("item_key").eq("family_id", familyId()).gte("purchased_at", since),
        db.from("list_items").select("title").eq("family_id", familyId()).eq("done", false),
        db.from("meals").select("eaten_on, title, recipe_id, food_groups").eq("family_id", familyId()).gte("eaten_on", weekAgo).order("eaten_on"),
      ]);
      if (error) throw new Error(error.message);
      const have = new Set([...(bought ?? []).map((b) => b.item_key), ...(listed ?? []).map((l) => l.title.trim().toLowerCase())]);
      const matches = (ingredient: string) => [...have].some((h) => h.length > 2 && ingredient.toLowerCase().includes(h));
      const ranked = (recipes ?? [])
        .filter((r) => (!max_minutes || !r.prep_minutes || r.prep_minutes <= max_minutes) && (!kid_friendly_only || r.kid_friendly))
        .map(({ id, ...r }) => {
          const inHand = r.ingredients.filter(matches);
          const last = (eaten ?? []).filter((m) => m.recipe_id === id || m.title.toLowerCase() === r.title.toLowerCase()).at(-1);
          return {
            ...r,
            ingredients_in_hand: inHand,
            ingredients_missing: r.ingredients.filter((i: string) => !matches(i)),
            last_eaten_this_week: last?.eaten_on ?? null,
            score: (r.favorite ? 3 : 0) + (r.kid_friendly ? 1 : 0) + inHand.length - (last ? 4 : 0),
          };
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, 8);
      const lastWeek = {
        meals: (eaten ?? []).map((m) => ({ date: m.eaten_on, title: m.title, food_groups: m.food_groups })),
        food_group_counts: groupCounts(eaten ?? []),
      };
      if (!ranked.length) {
        return text({
          note: "No recipes saved yet. Suggest ideas from general knowledge that balance last week, and offer to save the ones they like with add_recipe.",
          last_week: lastWeek,
        });
      }
      return text({ recipes: ranked, last_week: lastWeek });
    },
  );

  server.registerTool(
    "log_meal",
    {
      title: "Log a meal",
      description:
        "Record what the family ate (the meals journal). Used to suggest balanced meals and, later, to anticipate groceries. One call per meal.",
      inputSchema: z.object({
        title: z.string().min(1).describe("What was eaten, e.g. 'Salmon, potatoes and green beans' or a recipe name"),
        date: z.string().optional().describe("YYYY-MM-DD, Stockholm; default today"),
        slot: z.enum(["breakfast", "lunch", "dinner", "snack"]).optional().describe("Default dinner"),
        food_groups: z
          .array(z.enum(FOOD_GROUP_IDS))
          .optional()
          .describe("What was on the plate: vegetables, fruit, legumes, fish, poultry, red_meat, processed_meat, eggs, dairy, starch (pasta/rice/potatoes/bread), treat (sweets/fried/fast food)"),
        place: z.enum(["home", "out", "takeaway"]).optional().describe("Default home"),
        who: z.array(z.string()).optional().describe("First names of who ate, if not the whole family"),
        recipe: z.string().optional().describe("Name of a saved recipe, if it was one"),
        notes: z.string().optional().describe("e.g. 'too salty'"),
        reaction: z.enum(["loved", "ok", "refused"]).optional().describe("How the kid took it (when a kid ate): loved, ok (ate a bit), refused"),
      }),
    },
    async (m) => {
      const db = createAdminClient();
      const date = m.date ?? utcToStockholm(new Date().toISOString()).slice(0, 10);
      let recipeId: string | null = null;
      const recipeName = (m.recipe ?? m.title).trim();
      const { data: recipes } = await db.from("recipes").select("id, title").eq("family_id", familyId()).ilike("title", recipeName);
      if (recipes?.length) recipeId = recipes[0].id;
      else if (m.recipe) throw new Error(`No saved recipe called "${m.recipe}". Log it without "recipe", or save it first with add_recipe.`);
      const memberIds = await Promise.all((m.who ?? []).map((n) => memberIdByName(n)));
      const { error } = await db.from("meals").insert({
        family_id: familyId(),
        eaten_on: date,
        slot: m.slot ?? "dinner",
        title: m.title.trim(),
        recipe_id: recipeId,
        food_groups: m.food_groups ?? [],
        place: m.place ?? "home",
        member_ids: memberIds.filter(Boolean),
        notes: m.notes ?? null,
        reaction: m.reaction ?? null,
        created_by: createdBy(),
      });
      if (error) throw new Error(error.message);
      return text(`Logged ${m.slot ?? "dinner"} on ${date}: ${m.title}${recipeId ? " (saved recipe)" : ""}.`);
    },
  );

  server.registerTool(
    "get_meals",
    {
      title: "What we ate",
      description:
        "The meals journal for the last days, with how many meals touched each food group (to judge balance). With 'who' = a kid: that kid's meals (their own and the family's), how they took them, and what they love or refuse over the last 90 days.",
      inputSchema: z.object({
        days: z.number().int().min(1).max(90).optional().describe("Default 7"),
        who: z.string().optional().describe("Only meals this person ate (first name), e.g. the kid"),
      }),
    },
    async ({ days, who }) => {
      const db = createAdminClient();
      const since = utcToStockholm(new Date(Date.now() - ((days ?? 7) - 1) * 86400000).toISOString()).slice(0, 10);
      const personId = who ? await memberIdByName(who) : null;
      const tasteSince = utcToStockholm(new Date(Date.now() - 89 * 86400000).toISOString()).slice(0, 10);
      let query = db
        .from("meals")
        .select("eaten_on, slot, title, food_groups, place, member_ids, notes, reaction")
        .eq("family_id", familyId())
        .gte("eaten_on", personId ? (tasteSince < since ? tasteSince : since) : since)
        .order("eaten_on")
        .order("created_at");
      if (personId) query = query.or(`member_ids.cs.{${personId}},member_ids.eq.{}`);
      const [{ data, error }, { data: members }] = await Promise.all([query, db.from("members").select("id, name").eq("family_id", familyId())]);
      if (error) throw new Error(error.message);
      const name = (id: string) => members?.find((x) => x.id === id)?.name ?? "?";
      const all = data ?? [];
      const inRange = all.filter((m) => m.eaten_on >= since);
      const meals = inRange.map(({ member_ids, reaction, ...m }) => ({ ...m, who: member_ids.length ? member_ids.map(name) : "everyone", ...(reaction ? { reaction } : {}) }));
      const tastes = (r: string) => [...new Set(all.filter((m) => m.reaction === r).map((m) => m.title))];
      return text({
        since,
        meals,
        food_group_counts: groupCounts(inRange),
        ...(personId ? { loves: tastes("loved"), refuses: tastes("refused") } : {}),
      });
    },
  );

  server.registerTool(
    "plan_groceries",
    {
      title: "Plan groceries from habits",
      description:
        "Everything needed to anticipate the shopping: home-cooked meals of the last weeks (with recipe ingredients), dishes the family eats often, food groups per week, items probably running out, and what is already on the shopping list.",
      inputSchema: z.object({
        weeks: z.number().int().min(1).max(12).optional().describe("How far back to look at meals, default 4"),
        within_days: z.number().int().min(1).max(30).optional().describe("Horizon for items running out, default 7"),
      }),
    },
    async ({ weeks, within_days }) => {
      const db = createAdminClient();
      const w = weeks ?? 4;
      const since = utcToStockholm(new Date(Date.now() - (w * 7 - 1) * 86400000).toISOString()).slice(0, 10);
      const until = new Date(Date.now() + (within_days ?? 7) * 86400000).toISOString().slice(0, 10);
      const [{ data: meals, error }, { data: recipes }, { data: due }, { data: listed }] = await Promise.all([
        db.from("meals").select("eaten_on, slot, title, recipe_id, food_groups, place").eq("family_id", familyId()).gte("eaten_on", since).order("eaten_on"),
        db.from("recipes").select("id, title, ingredients, favorite").eq("family_id", familyId()),
        db.from("restock_suggestions").select("item_name, avg_interval_days, next_due_on").eq("family_id", familyId()).lte("next_due_on", until).order("next_due_on"),
        db.from("list_items").select("title, quantity, lists!inner(kind)").eq("family_id", familyId()).eq("done", false).eq("lists.kind", "grocery"),
      ]);
      if (error) throw new Error(error.message);
      const recipe = (id: string | null) => recipes?.find((r) => r.id === id);
      const home = (meals ?? []).filter((m) => m.place === "home");
      // Dishes eaten more than once: the family's habits.
      const often = new Map<string, { title: string; times: number; last: string; ingredients: string[] }>();
      for (const m of home) {
        const r = recipe(m.recipe_id);
        const key = (r?.title ?? m.title).trim().toLowerCase();
        const cur = often.get(key) ?? { title: r?.title ?? m.title, times: 0, last: m.eaten_on, ingredients: r?.ingredients ?? [] };
        often.set(key, { ...cur, times: cur.times + 1, last: m.eaten_on });
      }
      const counts = groupCounts(meals ?? []);
      return text({
        since,
        meals_logged: meals?.length ?? 0,
        note:
          (meals?.length ?? 0) < 10
            ? "Few meals logged so far: habits are not reliable yet. Lean on running_out and favourites, and say so."
            : undefined,
        home_meals: home.map((m) => ({ date: m.eaten_on, slot: m.slot, title: m.title, ingredients: recipe(m.recipe_id)?.ingredients })),
        eaten_often: [...often.values()].filter((d) => d.times > 1).sort((a, b) => b.times - a.times),
        food_groups_per_week: Object.fromEntries(Object.entries(counts).map(([g, n]) => [g, Math.round((n / w) * 10) / 10])),
        favourite_recipes: (recipes ?? []).filter((r) => r.favorite).map((r) => ({ title: r.title, ingredients: r.ingredients })),
        running_out: due ?? [],
        already_on_list: (listed ?? []).map((l) => (l.quantity ? `${l.quantity} ${l.title}` : l.title)),
      });
    },
  );

  server.registerTool(
    "log_receipt",
    {
      title: "Log a receipt",
      description:
        "Record everything bought on a receipt (read from a photo). Logs each line as a purchase (with store and price) and checks off matching items on the shopping lists.",
      inputSchema: z.object({
        store: z.string().optional().describe("e.g. ICA Maxi Lindhagen"),
        date: z.string().optional().describe("Purchase date YYYY-MM-DD (Stockholm); default today"),
        items: z
          .array(
            z.object({
              name: z.string().min(1).describe("Normalized item name the family uses, e.g. 'Milk' (not 'MELLANMJ 1,5%')"),
              quantity: z.string().optional(),
              price: z.number().optional().describe("Line total in SEK"),
            }),
          )
          .min(1),
      }),
    },
    async ({ store, date, items }) => {
      const db = createAdminClient();
      const purchasedAt = date ? stockholmToUtc(`${date}T12:00`) : new Date().toISOString();
      // Log purchases first: the check-off trigger then skips its own duplicate.
      const { error } = await db.from("purchases").insert(
        items.map((i) => ({
          family_id: familyId(),
          item_name: i.name.trim(),
          quantity: i.quantity ?? null,
          price: i.price ?? null,
          store: store ?? null,
          source: "receipt",
          purchased_at: purchasedAt,
          created_by: createdBy(),
        })),
      );
      if (error) throw new Error(error.message);

      const { data: open } = await db
        .from("list_items")
        .select("id, title, lists!inner(kind)")
        .eq("family_id", familyId())
        .eq("done", false)
        .eq("lists.kind", "grocery");
      const names = items.map((i) => i.name.trim().toLowerCase());
      const hits = (open ?? []).filter((o) => {
        const t = o.title.trim().toLowerCase();
        return names.some((n) => n === t || (t.length > 2 && n.includes(t)) || (n.length > 2 && t.includes(n)));
      });
      if (hits.length) {
        await db.from("list_items").update({ done: true, done_at: new Date().toISOString() }).in("id", hits.map((h) => h.id));
      }
      const total = items.reduce((s, i) => s + (i.price ?? 0), 0);
      return text({
        logged: items.length,
        store: store ?? null,
        total_sek: total ? Math.round(total * 100) / 100 : null,
        checked_off_from_list: hits.map((h) => h.title),
      });
    },
  );

  server.registerTool(
    "send_gift",
    {
      title: "Send a little gift",
      description:
        "Send a family member a small gift (emoji + optional note) that they unwrap next time they open the app. One at a time: while the last one to that person is still wrapped, a new one is refused.",
      inputSchema: z.object({
        to: z.string().describe("First name of the family member with an account, e.g. 'Jennie'"),
        emoji: z.string().max(16).optional().describe("Default ❤️"),
        message: z.string().max(140).optional(),
      }),
    },
    async ({ to, emoji, message }) => {
      const from = createdBy();
      if (!from) throw new Error("Gifts need a personal connector link (Me → Reminders & AI) so we know who sends it.");
      const db = createAdminClient();
      const { data: people } = await db.from("profiles").select("id, display_name").eq("family_id", familyId());
      const n = to.trim().toLowerCase();
      const target =
        (people ?? []).find((p) => p.display_name.toLowerCase() === n) ?? (people ?? []).find((p) => p.display_name.toLowerCase().startsWith(n));
      if (!target) throw new Error(`No account named "${to}". People with an account: ${(people ?? []).map((p) => p.display_name).join(", ")}`);
      if (target.id === from) throw new Error("You can't send a gift to yourself.");
      const { data: wrapped } = await db
        .from("gifts")
        .select("emoji, created_at")
        .eq("from_profile", from)
        .eq("to_profile", target.id)
        .is("opened_at", null)
        .maybeSingle();
      if (wrapped)
        return text(
          `${target.display_name} hasn't unwrapped your last gift yet (${wrapped.emoji}, sent ${wrapped.created_at.slice(0, 10)}). One at a time: it's waiting, you can send another once it's opened.`,
        );
      const { error } = await db
        .from("gifts")
        .insert({ family_id: familyId(), from_profile: from, to_profile: target.id, emoji: emoji || "❤️", message: message?.trim() || null });
      if (error) throw new Error(error.message);
      return text(`Sent ${emoji || "❤️"} to ${target.display_name}. They'll unwrap it next time they open Hembrain.`);
    },
  );

  server.registerTool(
    "get_work",
    {
      title: "Get my work space",
      description:
        "The speaker's private work organiser: people (role + notes on what they do), projects (people + notes), recurring meetings (attendees), open and waiting items, and a per-person summary. Filter by person (their items + items on their projects), project, or meeting (today's agenda, what attendees still owe, what is set for next time). Set include_done for what got done recently (up to 60 days back), e.g. for a recap of who did what.",
      inputSchema: z.object({
        person: z.string().optional(),
        project: z.string().optional(),
        meeting: z.string().optional(),
        include_done: z.boolean().optional().describe("Also return items done recently"),
        done_since: z.string().optional().describe("With include_done: only done on or after this date, YYYY-MM-DD"),
      }),
    },
    async ({ person, project, meeting, include_done, done_since }) => {
      const w = await loadWork();
      const names = (ids: string[]) => ids.map((id) => w.people.find((p) => p.id === id)?.name).filter(Boolean);
      const out = (items: WorkItem[]) => items.map((i) => workItemOut(i, w));
      const done = (keep: (i: WorkItem) => boolean) => (include_done ? { done: out(doneSince(w, done_since).filter(keep)) } : {});
      if (person) {
        const p = findWork(w.people, person, "person");
        const { direct, viaProjects } = personItems(p, w.items, w.projects);
        return text({ person: p.name, role: p.role, notes: p.notes, items: out(direct), on_their_projects: out(viaProjects), ...done((i) => i.person_id === p.id) });
      }
      if (project) {
        const p = findWork(w.projects, project, "project");
        return text({ project: p.name, notes: p.notes, people: names(p.person_ids), items: out(w.items.filter((i) => i.project_id === p.id)), ...done((i) => i.project_id === p.id) });
      }
      if (meeting) {
        const m = findWork(w.meetings, meeting, "meeting");
        const today = workToday();
        const { forMeeting, byPerson, nextTime, waiting } = meetingAgenda(m, w.items, today);
        const attendees = new Set(m.person_ids);
        return text({
          meeting: m.name,
          day: m.weekday ? WEEKDAYS[m.weekday] : null,
          next_meeting: nextMeetingDate(m, today),
          attendees: names(m.person_ids),
          // Collective points first, then each attendee's own: present them in that order.
          agenda: out(forMeeting),
          agenda_by_person: byPerson.map((g) => ({ person: names([g.personId])[0], items: out(g.items) })),
          waiting_on_attendees: out(waiting),
          set_for_next_time: out(nextTime),
          ...done((i) => i.meeting_id === m.id || (!!i.person_id && attendees.has(i.person_id))),
        });
      }
      return text({
        today: workToday(),
        people: w.people.map((p) => ({ name: p.name, role: p.role, notes: p.notes || undefined })),
        projects: w.projects.map((p) => ({ name: p.name, people: names(p.person_ids), notes: p.notes || undefined, archived: p.archived || undefined })),
        meetings: w.meetings.map((m) => ({ name: m.name, day: m.weekday ? WEEKDAYS[m.weekday] : null, attendees: names(m.person_ids) })),
        summary_by_person: peopleSummary(w.people, w.items, doneSince(w, done_since)),
        items: out(w.items),
        ...done(() => true),
      });
    },
  );

  server.registerTool(
    "add_work_items",
    {
      title: "Add to my work space",
      description:
        "File one or more items in the speaker's private work space. Set person / project / meeting with names from get_work, and kind: todo (I do it), give (hand it to the person), discuss (bring it up with the person). To hand the same thing to several people, add one item per person. next_time keeps it off the meeting's agenda until its next occurrence (decided at the end of a meeting, for next week).",
      inputSchema: z.object({
        items: z
          .array(
            z.object({
              title: z.string().min(1).max(500),
              kind: z.enum(["todo", "give", "discuss"]).optional().describe("Default todo"),
              priority: z.boolean().optional().describe("Urgent / important: listed first"),
              person: z.string().optional(),
              project: z.string().optional(),
              meeting: z.string().optional().describe("Recurring meeting where it should come up"),
              next_time: z.boolean().optional().describe("With meeting: for its next occurrence, not today's"),
              not_before: z.string().optional().describe("Keep off agendas until this date, YYYY-MM-DD"),
              due: z.string().optional().describe("YYYY-MM-DD"),
              already_handed_over: z.boolean().optional().describe("Already given to the person (e.g. assigned during the meeting): now waiting on them"),
            }),
          )
          .min(1)
          .max(50),
      }),
    },
    async ({ items }) => {
      const w = await loadWork();
      const now = new Date().toISOString();
      const rows = items.map((i) => {
        const meetingId = workRef(w.meetings, i.meeting, "meeting") ?? null;
        const meeting = w.meetings.find((m) => m.id === meetingId);
        if (i.next_time && !meeting) throw new Error(`"${i.title}": next_time needs a meeting.`);
        return {
          family_id: familyId(),
          profile_id: ownerId(),
          title: i.title.trim(),
          kind: i.kind ?? "todo",
          priority: i.priority ?? false,
          person_id: workRef(w.people, i.person, "person") ?? null,
          project_id: workRef(w.projects, i.project, "project") ?? null,
          meeting_id: meetingId,
          not_before: i.next_time && meeting ? nextMeetingDate(meeting, workToday()) : i.not_before || null,
          due_date: i.due || null,
          status: i.already_handed_over ? "waiting" : "open",
          waiting_since: i.already_handed_over ? now : null,
        };
      });
      const { data, error } = await createAdminClient().from("work_items").insert(rows).select("*");
      if (error) throw new Error(error.message);
      return text({ added: ((data ?? []) as WorkItem[]).map((i) => workItemOut(i, w)) });
    },
  );

  server.registerTool(
    "update_work_item",
    {
      title: "Update a work item",
      description:
        "Change a work item by id (from get_work): status open / waiting (handed over, waiting on the person) / done, or re-file it. An empty string clears person, project, meeting, due or not_before.",
      inputSchema: z.object({
        id: z.string().uuid(),
        title: z.string().min(1).max(500).optional(),
        kind: z.enum(["todo", "give", "discuss"]).optional(),
        status: z.enum(["open", "waiting", "done"]).optional(),
        priority: z.boolean().optional(),
        person: z.string().optional(),
        project: z.string().optional(),
        meeting: z.string().optional(),
        due: z.string().optional(),
        not_before: z.string().optional().describe("Keep off agendas until this date, YYYY-MM-DD"),
      }),
    },
    async ({ id, title, kind, status, priority, person, project, meeting, due, not_before }) => {
      const w = await loadWork();
      const db = createAdminClient();
      const { data: before } = await db.from("work_items").select("*").eq("id", id).eq("profile_id", ownerId()).maybeSingle();
      if (!before) throw new Error("No work item with that id in your space.");
      const row: Record<string, unknown> = {};
      if (title !== undefined) row.title = title.trim();
      if (kind !== undefined) row.kind = kind;
      if (priority !== undefined) row.priority = priority;
      if (status !== undefined && status !== before.status) {
        const now = new Date().toISOString();
        row.status = status;
        // Kept once done: how long it waited on the person.
        row.waiting_since = status === "waiting" ? now : status === "done" ? before.waiting_since : null;
        row.done_at = status === "done" ? now : null;
      }
      const refs = { person_id: workRef(w.people, person, "person"), project_id: workRef(w.projects, project, "project"), meeting_id: workRef(w.meetings, meeting, "meeting") };
      for (const [k, v] of Object.entries(refs)) if (v !== undefined) row[k] = v;
      if (due !== undefined) row.due_date = due || null;
      if (not_before !== undefined) row.not_before = not_before || null;
      const { data, error } = await db.from("work_items").update(row).eq("id", id).eq("profile_id", ownerId()).select("*").single();
      if (error) throw new Error(error.message);
      return text({ updated: workItemOut(data as WorkItem, w) });
    },
  );

  server.registerTool(
    "set_work_entry",
    {
      title: "Add or edit a work person, project or meeting",
      description:
        "Create, or update (matched by name), a person, project or recurring meeting in the speaker's private work space. Ask the user before creating a new one. Keep notes up to date with what the user tells you (job, what they own, who decides): they are how you file things later.",
      inputSchema: z.object({
        type: z.enum(["person", "project", "meeting"]),
        name: z.string().min(1).max(80),
        new_name: z.string().min(1).max(80).optional().describe("Rename"),
        role: z.enum(["boss", "peer", "team", "other"]).optional().describe("person: boss = my manager, team = reports to me, peer = colleague"),
        notes: z.string().max(2000).optional().describe("person or project: replaces the notes (job, what they own, context)"),
        people: z.array(z.string()).optional().describe("project: people on it; meeting: attendees (names of existing people)"),
        weekday: z.number().int().min(1).max(7).optional().describe("meeting: ISO weekday, 1 = Monday"),
        archived: z.boolean().optional().describe("project"),
      }),
    },
    async ({ type, name, new_name, role, notes, people, weekday, archived }) => {
      const w = await loadWork();
      const db = createAdminClient();
      const table = type === "person" ? "work_people" : type === "project" ? "work_projects" : "work_meetings";
      const rows: { id: string; name: string }[] = type === "person" ? w.people : type === "project" ? w.projects : w.meetings;
      const existing = findByName(rows, name);
      const row: Record<string, unknown> = {};
      if (new_name || !existing) row.name = (new_name ?? name).trim();
      if (type === "person" && role) row.role = role;
      if (type !== "meeting" && notes !== undefined) row.notes = notes.trim();
      if (type !== "person" && people) row.person_ids = people.map((n) => workRef(w.people, n, "person")).filter(Boolean);
      if (type === "meeting" && weekday !== undefined) row.weekday = weekday;
      if (type === "project" && archived !== undefined) row.archived = archived;
      const { error } = existing
        ? await db.from(table).update(row).eq("id", existing.id).eq("profile_id", ownerId())
        : await db.from(table).insert({ ...row, family_id: familyId(), profile_id: ownerId() });
      if (error) throw new Error(error.message);
      return text(`${existing ? "Updated" : "Created"} ${type} "${(new_name ?? existing?.name ?? name).trim()}".`);
    },
  );

  server.registerTool(
    "get_portfolio",
    {
      title: "Get my share portfolio",
      description:
        "The speaker's private share portfolio: holdings (shares, average cost, last price and its date, value, unrealised gain, weight), totals (value, invested, realised gains, dividends, fees, total return), what has no price or an old one (to refresh with update_prices), and the latest transactions. Amounts are in SEK. Filter on one share with symbol; set from to list every transaction since a date.",
      inputSchema: z.object({
        symbol: z.string().optional().describe("Ticker or name of one holding"),
        from: z.string().optional().describe("List all transactions on or after this date, YYYY-MM-DD (default: the 20 latest)"),
      }),
    },
    async ({ symbol, from }) => {
      const { txs, prices } = await loadPortfolio();
      const sum = summarize(txs, prices);
      const today = workToday();
      const round = (v: number | null) => (v === null ? null : Math.round(v * 100) / 100);
      const holdingOut = (h: Holding) => ({
        symbol: h.symbol,
        name: h.name ?? undefined,
        shares: h.quantity,
        average_cost: round(h.avgCost),
        invested: round(h.cost),
        last_price: h.price ? { price: Number(h.price.price), currency: h.price.currency, fx_to_sek: Number(h.price.fx), on: h.price.price_on } : null,
        value: round(h.value),
        unrealised_gain: round(h.gain),
        unrealised_pct: h.gainPct === null ? null : Math.round(h.gainPct * 1000) / 10,
        weight_pct: h.weight === null ? null : Math.round(h.weight * 1000) / 10,
        realised_gain: round(h.realized) || undefined,
        dividends: round(h.dividends) || undefined,
      });
      const txOut = (x: PortfolioTx) => ({
        id: x.id,
        date: x.traded_on,
        kind: x.kind,
        symbol: x.symbol ?? undefined,
        name: x.name ?? undefined,
        shares: x.quantity === null ? undefined : Number(x.quantity),
        price: x.price === null ? undefined : Number(x.price),
        currency: x.currency,
        amount_sek: Number(x.amount),
        fee: Number(x.fee) || undefined,
        account: x.account ?? undefined,
        note: x.note ?? undefined,
      });
      const newestFirst = [...sortTx(txs)].reverse();
      if (symbol) {
        const all = [...sum.holdings, ...sum.closed];
        const key = normSymbol(symbol);
        const h = all.find((x) => x.symbol === key) ?? all.find((x) => fold(x.name ?? "").includes(fold(symbol)));
        if (!h) throw new Error(`No "${symbol}" in the portfolio. Held: ${sum.holdings.map((x) => x.symbol).join(", ") || "nothing"}.`);
        return text({
          ...holdingOut(h),
          transactions: newestFirst.filter((x) => x.symbol && normSymbol(x.symbol) === h.symbol).map(txOut),
          prices: prices.filter((p) => normSymbol(p.symbol) === h.symbol).slice(-30).map((p) => ({ on: p.price_on, price: Number(p.price), currency: p.currency })),
        });
      }
      const stale = sum.holdings.filter((h) => !h.price || daysBetween(h.price.price_on, today) > 3).map((h) => h.symbol);
      return text({
        today,
        currency: BASE_CURRENCY,
        value: round(sum.value),
        invested: round(sum.cost),
        unrealised_gain: round(sum.unrealized),
        realised_gain: round(sum.realized),
        dividends: round(sum.dividends),
        fees: round(sum.fees) || undefined,
        total_return: round(sum.totalReturn),
        cash: round(sum.cash) ?? undefined,
        no_price_yet: sum.unpriced.length ? sum.unpriced : undefined,
        prices_to_refresh: stale.length ? stale : undefined,
        holdings: sum.holdings.map(holdingOut),
        sold: sum.closed.map((h) => ({ symbol: h.symbol, name: h.name ?? undefined, realised_gain: round(h.realized), dividends: round(h.dividends) || undefined })),
        transactions: (from ? newestFirst.filter((x) => x.traded_on >= from) : newestFirst.slice(0, 20)).map(txOut),
        transaction_count: txs.length,
      });
    },
  );

  server.registerTool(
    "add_transactions",
    {
      title: "Log trades in my portfolio",
      description:
        "Log one or more transactions in the speaker's private portfolio: buy, sell, dividend, deposit, withdrawal, fee (account fees, foreign withholding tax). Also for importing a broker's transaction export (e.g. Avanza): one entry per line, up to 500 per call. amount = the cash that moved in SEK, always positive (buy: paid including the fee; sell: received after the fee); it can be left out for a SEK trade (shares × price ± fee). Lines already in the portfolio (same date, kind, share, shares, amount and account, or same external_id) are skipped, so re-importing an export is safe.",
      inputSchema: z.object({
        transactions: z
          .array(
            z.object({
              date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("YYYY-MM-DD"),
              kind: z.enum(TX_KIND_IDS),
              symbol: z.string().max(40).optional().describe("Ticker as the broker shows it, e.g. 'INVE B', 'AAPL'. Required for buy, sell, dividend"),
              name: z.string().max(120).optional().describe("Full name, e.g. 'Investor B'"),
              isin: z.string().optional(),
              shares: z.number().positive().optional().describe("Required for buy and sell"),
              price: z.number().nonnegative().optional().describe("Price per share in its own currency"),
              currency: z.string().length(3).optional().describe("Currency of price, default SEK"),
              fee: z.number().nonnegative().optional().describe("Courtage in SEK"),
              amount: z.number().optional().describe("Cash that moved, SEK (sign ignored)"),
              account: z.string().max(60).optional().describe("ISK, KF, AF…"),
              note: z.string().max(500).optional(),
              external_id: z.string().max(200).optional().describe("The broker's own reference, if the export has one"),
            }),
          )
          .min(1)
          .max(500),
      }),
    },
    async ({ transactions }) => {
      const { txs } = await loadPortfolio();
      const known = new Set(txs.map((x) => txKey(x)));
      const knownExt = new Set(txs.map((x) => x.external_id).filter(Boolean));
      const rows: Record<string, unknown>[] = [];
      const skipped: string[] = [];
      for (const x of transactions) {
        const label = `${x.date} ${x.kind} ${x.symbol ?? ""}`.trim();
        const trade = x.kind === "buy" || x.kind === "sell";
        if ((trade || x.kind === "dividend") && !x.symbol) throw new Error(`${label}: which share (symbol)?`);
        if (trade && !x.shares) throw new Error(`${label}: how many shares?`);
        const currency = (x.currency ?? BASE_CURRENCY).toUpperCase();
        const fee = Math.abs(x.fee ?? 0);
        let amount = x.amount === undefined ? null : Math.abs(x.amount);
        if (amount === null && trade && currency === BASE_CURRENCY && x.price !== undefined) amount = x.shares! * x.price + (x.kind === "buy" ? fee : -fee);
        if (amount === null) throw new Error(`${label}: amount in SEK needed${currency !== BASE_CURRENCY ? " (price is not in SEK)" : ""}.`);
        const row = {
          family_id: familyId(),
          profile_id: ownerId(),
          traded_on: x.date,
          kind: x.kind,
          symbol: x.symbol ? normSymbol(x.symbol) : null,
          name: x.name?.trim() || null,
          isin: x.isin?.trim().toUpperCase() || null,
          quantity: trade ? x.shares! : (x.shares ?? null),
          price: x.price ?? null,
          currency,
          fee: trade ? fee : 0,
          amount: Math.round(amount * 100) / 100,
          account: x.account?.trim() || null,
          note: x.note?.trim() || null,
          external_id: x.external_id?.trim() || null,
        };
        const key = txKey({ ...row, amount: row.amount });
        if ((row.external_id && knownExt.has(row.external_id)) || known.has(key)) {
          skipped.push(label);
          continue;
        }
        known.add(key);
        if (row.external_id) knownExt.add(row.external_id);
        rows.push(row);
      }
      if (rows.length) {
        const { error } = await createAdminClient().from("portfolio_transactions").insert(rows);
        if (error) throw new Error(error.message);
      }
      const after = await loadPortfolio();
      const sum = summarize(after.txs, after.prices);
      return text({
        added: rows.length,
        skipped_as_already_there: skipped.length ? skipped : undefined,
        holdings_now: sum.holdings.map((h) => ({ symbol: h.symbol, shares: h.quantity, has_price: !!h.price })),
        needs_a_price: sum.unpriced.length ? sum.unpriced : undefined,
      });
    },
  );

  server.registerTool(
    "update_prices",
    {
      title: "Update share prices",
      description:
        "Record the latest price (or a past closing price) of shares in the speaker's portfolio. One price per share and day: a second one the same day replaces it. For a share not priced in SEK give its currency and fx_to_sek (SEK per 1 unit of that currency, the same day). Keeps a history, which draws the value over time in the app.",
      inputSchema: z.object({
        prices: z
          .array(
            z.object({
              symbol: z.string().min(1).max(40).describe("As in get_portfolio"),
              price: z.number().nonnegative(),
              currency: z.string().length(3).optional().describe("Default SEK"),
              fx_to_sek: z.number().positive().optional().describe("Required when currency is not SEK"),
              date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Day of the price, default today"),
            }),
          )
          .min(1)
          .max(500),
      }),
    },
    async ({ prices }) => {
      const { txs } = await loadPortfolio();
      const traded = new Set(txs.filter((x) => x.symbol).map((x) => normSymbol(x.symbol!)));
      const rows = prices.map((p) => {
        const currency = (p.currency ?? BASE_CURRENCY).toUpperCase();
        if (currency !== BASE_CURRENCY && !p.fx_to_sek) throw new Error(`${p.symbol}: fx_to_sek needed for a price in ${currency}.`);
        return {
          family_id: familyId(),
          profile_id: ownerId(),
          symbol: normSymbol(p.symbol),
          price_on: p.date ?? workToday(),
          price: p.price,
          currency,
          fx: currency === BASE_CURRENCY ? 1 : p.fx_to_sek!,
        };
      });
      const { error } = await createAdminClient().from("portfolio_prices").upsert(rows, { onConflict: "profile_id,symbol,price_on" });
      if (error) throw new Error(error.message);
      const unknown = [...new Set(rows.map((r) => r.symbol).filter((s) => !traded.has(s)))];
      const after = await loadPortfolio();
      const sum = summarize(after.txs, after.prices);
      return text({
        saved: rows.length,
        not_in_portfolio: unknown.length ? unknown : undefined,
        value_now: Math.round(sum.value),
        still_without_price: sum.unpriced.length ? sum.unpriced : undefined,
      });
    },
  );

  server.registerTool(
    "update_transaction",
    {
      title: "Correct or remove a portfolio transaction",
      description:
        "Fix a transaction in the speaker's portfolio by id (from get_portfolio), or remove it with remove = true (only when the user asks).",
      inputSchema: z.object({
        id: z.string().uuid(),
        remove: z.boolean().optional(),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        kind: z.enum(TX_KIND_IDS).optional(),
        symbol: z.string().max(40).optional(),
        name: z.string().max(120).optional(),
        shares: z.number().positive().optional(),
        price: z.number().nonnegative().optional(),
        currency: z.string().length(3).optional(),
        fee: z.number().nonnegative().optional(),
        amount: z.number().optional().describe("SEK, sign ignored"),
        account: z.string().max(60).optional(),
        note: z.string().max(500).optional(),
      }),
    },
    async ({ id, remove, date, kind, symbol, name, shares, price, currency, fee, amount, account, note }) => {
      const db = createAdminClient();
      const { data: before } = await db.from("portfolio_transactions").select("*").eq("id", id).eq("profile_id", ownerId()).maybeSingle();
      if (!before) throw new Error("No transaction with that id in your portfolio.");
      if (remove) {
        const { error } = await db.from("portfolio_transactions").delete().eq("id", id).eq("profile_id", ownerId());
        if (error) throw new Error(error.message);
        return text(`Removed the ${before.kind} of ${before.traded_on}${before.symbol ? ` (${before.symbol})` : ""}.`);
      }
      const row: Record<string, unknown> = {};
      if (date !== undefined) row.traded_on = date;
      if (kind !== undefined) row.kind = kind;
      if (symbol !== undefined) row.symbol = symbol ? normSymbol(symbol) : null;
      if (name !== undefined) row.name = name.trim() || null;
      if (shares !== undefined) row.quantity = shares;
      if (price !== undefined) row.price = price;
      if (currency !== undefined) row.currency = currency.toUpperCase();
      if (fee !== undefined) row.fee = fee;
      if (amount !== undefined) row.amount = Math.round(Math.abs(amount) * 100) / 100;
      if (account !== undefined) row.account = account.trim() || null;
      if (note !== undefined) row.note = note.trim() || null;
      const { error } = await db.from("portfolio_transactions").update(row).eq("id", id).eq("profile_id", ownerId());
      if (error) throw new Error(error.message);
      return text(`Updated the transaction of ${(row.traded_on as string) ?? before.traded_on}.`);
    },
  );

  server.registerTool(
    "get_kid_sleep",
    {
      title: "Kid's sleep",
      description:
        "A kid's naps and nights for the last days (Stockholm time): bedtime, wake-up, night wakings, naps, totals per day, averages, age, and whether the kid is asleep right now or since when awake. Use it to suggest tonight's bedtime or nap times.",
      inputSchema: z.object({
        kid: z.string().optional().describe("First name; optional when the family has one kid"),
        days: z.number().int().min(1).max(30).optional().describe("Default 7"),
      }),
    },
    async ({ kid: kidName, days }) => {
      const kid = await kidByName(kidName);
      const n = days ?? 7;
      const since = new Date(Date.now() - (n + 1) * 86400000).toISOString();
      const { data, error } = await createAdminClient()
        .from("kid_sleep")
        .select("kind, starts_at, ends_at, wakings, notes")
        .eq("family_id", familyId())
        .eq("kid_id", kid.id)
        .gte("starts_at", since)
        .order("starts_at");
      if (error) throw new Error(error.message);
      const entries = (data ?? []) as Pick<KidSleep, "kind" | "starts_at" | "ends_at" | "wakings" | "notes">[];
      const now = new Date();
      const today = stockholmDay(now.toISOString());
      const perDay = sleepDays(entries, stockholmDay, now).filter((d) => d.day >= stockholmDay(new Date(Date.now() - n * 86400000).toISOString()));
      const full = perDay.filter((d) => d.day < today);
      const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
      const state = sleepState(entries);
      const noteOf = (start: string) => entries.find((e) => e.starts_at === start)?.notes ?? undefined;
      return text({
        kid: kid.name,
        age_months: kid.birthdate ? ageInMonths(kid.birthdate) : null,
        now: utcToStockholm(now.toISOString()),
        right_now: !state
          ? "nothing logged"
          : state.asleep
            ? `asleep (${state.kind}) since ${stockholmClock(state.since)}, ${minutesBetween(state.since, now)} min`
            : `awake since ${utcToStockholm(state.since)}, ${minutesBetween(state.since, now)} min`,
        days: perDay.map((d) => ({
          day: d.day,
          night: d.night
            ? { bedtime: stockholmClock(d.night.start), woke_up: d.night.end ? utcToStockholm(d.night.end) : "still asleep", minutes: d.night.minutes, wakings: d.night.wakings, notes: noteOf(d.night.start) }
            : null,
          naps: d.naps.map((x) => ({ from: stockholmClock(x.start), to: x.end ? stockholmClock(x.end) : "still asleep", minutes: x.minutes, notes: noteOf(x.start) })),
          total_minutes: d.night_minutes + d.nap_minutes,
        })),
        averages_full_days: {
          days: full.length,
          total_minutes: avg(full.map((d) => d.night_minutes + d.nap_minutes)),
          night_minutes: avg(full.filter((d) => d.night).map((d) => d.night_minutes)),
          nap_minutes: avg(full.map((d) => d.nap_minutes)),
          bedtime: avgClock(full.flatMap((d) => (d.night ? [d.night.start] : [])), stockholmMinutes, true),
          wake_up: avgClock(full.flatMap((d) => (d.night?.end ? [d.night.end] : [])), stockholmMinutes),
        },
        note: entries.length < 5 ? "Little logged so far: say the advice is rough until a few days are in." : undefined,
      });
    },
  );

  server.registerTool(
    "log_sleep",
    {
      title: "Log a kid's sleep",
      description:
        "Record a kid's nap or night. 'fell_asleep' starts it (start defaults to now), 'woke_up' ends the sleep in progress (end defaults to now; wakings adds night wakings), 'log' records a whole past sleep (start and end required). Times are Stockholm local (YYYY-MM-DDTHH:MM).",
      inputSchema: z.object({
        kid: z.string().optional().describe("First name; optional when the family has one kid"),
        action: z.enum(["fell_asleep", "woke_up", "log"]),
        kind: z.enum(["nap", "night"]).optional().describe("Default: night from 17:00 to 05:00, else nap"),
        start: z.string().optional(),
        end: z.string().optional(),
        wakings: z.number().int().min(0).max(30).optional().describe("Night wakings"),
        notes: z.string().max(500).optional().describe("e.g. 'teething', 'awake 1 h at 3'"),
      }),
    },
    async ({ kid: kidName, action, kind, start, end, wakings, notes }) => {
      const kid = await kidByName(kidName);
      const db = createAdminClient();
      const startIso = start ? stockholmToUtc(start) : new Date().toISOString();
      const hour = Number(stockholmClock(startIso).slice(0, 2));
      const k = kind ?? (hour >= 17 || hour < 5 ? "night" : "nap");
      if (action === "woke_up") {
        const { data: open } = await db
          .from("kid_sleep")
          .select("id, kind, starts_at, wakings")
          .eq("family_id", familyId())
          .eq("kid_id", kid.id)
          .is("ends_at", null)
          .order("starts_at", { ascending: false })
          .limit(1);
        const cur = open?.[0];
        if (!cur) throw new Error(`${kid.name} has no sleep in progress. Use action "log" with start and end.`);
        const endIso = end ? stockholmToUtc(end) : new Date().toISOString();
        if (endIso <= cur.starts_at) throw new Error(`The sleep in progress started at ${utcToStockholm(cur.starts_at)}; the end must be after it.`);
        const { error } = await db
          .from("kid_sleep")
          .update({ ends_at: endIso, wakings: cur.wakings + (wakings ?? 0), ...(notes ? { notes } : {}) })
          .eq("id", cur.id)
          .eq("family_id", familyId());
        if (error) throw new Error(error.message);
        return text(`${kid.name} woke up at ${stockholmClock(endIso)} after a ${cur.kind} of ${minutesBetween(cur.starts_at, endIso)} min.`);
      }
      if (action === "log" && (!start || !end)) throw new Error('"log" needs start and end.');
      const endIso = action === "log" && end ? stockholmToUtc(end) : null;
      if (endIso && endIso <= startIso) throw new Error("The end must be after the start.");
      const { error } = await db.from("kid_sleep").insert({
        family_id: familyId(),
        kid_id: kid.id,
        kind: k,
        starts_at: startIso,
        ends_at: endIso,
        wakings: wakings ?? 0,
        notes: notes ?? null,
        created_by: createdBy(),
      });
      if (error) throw new Error(error.message);
      return text(
        endIso
          ? `Logged ${kid.name}'s ${k} on ${k === "night" ? nightDay(startIso, stockholmDay) : stockholmDay(startIso)}: ${stockholmClock(startIso)} → ${stockholmClock(endIso)} (${minutesBetween(startIso, endIso)} min).`
          : `${kid.name} fell asleep (${k}) at ${stockholmClock(startIso)}.`,
      );
    },
  );

  server.registerTool(
    "get_wardrobe",
    {
      title: "Kid's wardrobe",
      description:
        "A kid's clothing and shoe sizes, the clothes they have (by category, with size), what's on the to-buy list, what's too small, and the season's essentials nothing covers yet.",
      inputSchema: z.object({ kid: z.string().optional().describe("First name; optional when the family has one kid") }),
    },
    async ({ kid: kidName }) => {
      const kid = await kidByName(kidName);
      const { data, error } = await createAdminClient()
        .from("kid_clothes")
        .select("title, category, size, status, notes")
        .eq("family_id", familyId())
        .eq("kid_id", kid.id)
        .order("created_at");
      if (error) throw new Error(error.message);
      const rows = (data ?? []) as Pick<KidClothes, "title" | "category" | "size" | "status" | "notes">[];
      const age = kid.birthdate ? ageInMonths(kid.birthdate) : null;
      const out = (r: (typeof rows)[number]) => ({
        title: r.title,
        size: r.size ?? undefined,
        notes: r.notes ?? undefined,
        ...(r.status === "have" && probablyTooSmall(r.size, r.category === "shoes" ? kid.shoe_size : kid.clothing_size, age, r.category === "shoes") ? { probably_too_small: true } : {}),
      });
      const has: Record<string, ReturnType<typeof out>[]> = {};
      for (const r of rows.filter((x) => x.status === "have")) (has[r.category] ??= []).push(out(r));
      return text({
        kid: kid.name,
        age_months: age,
        clothing_size: kid.clothing_size,
        shoe_size: kid.shoe_size,
        sizes_updated_on: kid.sizes_updated_on,
        season: coldSeason() ? "cold (October–April)" : "warm (May–September)",
        has,
        to_buy: rows.filter((x) => x.status === "need").map(out),
        too_small: rows.filter((x) => x.status === "outgrown").map(out),
        missing_essentials: missingEssentials(rows, (x) => x).map((e) => e.title),
        categories: CLOTHES_CATEGORY_IDS,
      });
    },
  );

  server.registerTool(
    "update_wardrobe",
    {
      title: "Update a kid's wardrobe",
      description:
        "Set a kid's sizes, add clothes they have or need to buy, and mark to-buy items as bought (matched by title). Tell the user what changed.",
      inputSchema: z.object({
        kid: z.string().optional().describe("First name; optional when the family has one kid"),
        clothing_size: z.string().max(20).optional().describe("e.g. '92' (cm, Nordic sizing)"),
        shoe_size: z.string().max(20).optional().describe("EU size, e.g. '23'"),
        add: z
          .array(
            z.object({
              title: z.string().min(1).max(200),
              category: z.enum(CLOTHES_CATEGORY_IDS).optional().describe(CLOTHES_CATEGORIES.map((c) => `${c.id} = ${c.label}`).join("; ")),
              size: z.string().max(20).optional().describe("Default: the kid's current size (shoe size for shoes)"),
              status: z.enum(["have", "need", "outgrown"]).optional().describe("have (default), need = to buy, outgrown = too small"),
              notes: z.string().max(500).optional(),
            }),
          )
          .optional(),
        bought: z.array(z.string()).optional().describe("Titles on the to-buy list that were bought"),
      }),
    },
    async ({ kid: kidName, clothing_size, shoe_size, add, bought }) => {
      const kid = await kidByName(kidName);
      const db = createAdminClient();
      const done: string[] = [];
      if (clothing_size !== undefined || shoe_size !== undefined) {
        const row: Record<string, unknown> = { sizes_updated_on: stockholmDay(new Date().toISOString()) };
        if (clothing_size !== undefined) row.clothing_size = clothing_size.trim() || null;
        if (shoe_size !== undefined) row.shoe_size = shoe_size.trim() || null;
        const { error } = await db.from("members").update(row).eq("id", kid.id).eq("family_id", familyId());
        if (error) throw new Error(error.message);
        done.push(`sizes: clothes ${clothing_size ?? kid.clothing_size ?? "?"}, shoes ${shoe_size ?? kid.shoe_size ?? "?"}`);
      }
      const clothes = (clothing_size ?? kid.clothing_size) || null;
      const shoes = (shoe_size ?? kid.shoe_size) || null;
      if (add?.length) {
        const { error } = await db.from("kid_clothes").insert(
          add.map((a) => ({
            family_id: familyId(),
            kid_id: kid.id,
            title: a.title.trim(),
            category: a.category ?? "other",
            size: a.size ?? (a.category === "shoes" ? shoes : clothes),
            status: a.status ?? "have",
            notes: a.notes ?? null,
            created_by: createdBy(),
          })),
        );
        if (error) throw new Error(error.message);
        done.push(`added ${add.map((a) => `${a.title} (${a.status ?? "have"})`).join(", ")}`);
      }
      if (bought?.length) {
        const { data: need } = await db.from("kid_clothes").select("id, title").eq("family_id", familyId()).eq("kid_id", kid.id).eq("status", "need");
        const missing: string[] = [];
        for (const b of bought) {
          const n = b.trim().toLowerCase();
          const hit = (need ?? []).find((x) => x.title.toLowerCase() === n) ?? (need ?? []).find((x) => x.title.toLowerCase().includes(n));
          if (!hit) {
            missing.push(b);
            continue;
          }
          await db.from("kid_clothes").update({ status: "have", updated_at: new Date().toISOString() }).eq("id", hit.id).eq("family_id", familyId());
          done.push(`bought ${hit.title}`);
        }
        if (missing.length) done.push(`not on the to-buy list: ${missing.join(", ")} (add them with status "have" if needed)`);
      }
      return text(done.length ? `${kid.name}: ${done.join("; ")}.` : "Nothing to change.");
    },
  );

  server.registerTool(
    "get_travels",
    {
      title: "Countries we've been to",
      description: "Every family member's visited countries (Travels map) with the first year when known, the ones all of us have been to, and the timeline of trips (newest first: country, month, who, note).",
      inputSchema: z.object({}),
    },
    async () => {
      const db = createAdminClient();
      const [{ data: people }, { data: rows, error }] = await Promise.all([
        db.from("members").select("id, name").eq("family_id", familyId()).order("created_at"),
        db.from("visited_countries").select("member_id, country, first_year, note").eq("family_id", familyId()),
      ]);
      const { data: trips } = await db
        .from("trips")
        .select("country, start_month, end_month, lived, note, member_ids")
        .eq("family_id", familyId())
        .order("start_month", { ascending: false, nullsFirst: false });
      if (error) throw new Error(error.message);
      const all = rows ?? [];
      const byPerson = (people ?? []).map((p) => ({
        name: p.name,
        countries: all
          .filter((r) => r.member_id === p.id)
          .map((r) => ({ code: r.country, name: countryName(r.country), ...(r.first_year ? { first_year: r.first_year } : {}), ...(r.note ? { note: r.note } : {}) }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      }));
      const codes = [...new Set(all.map((r) => r.country))];
      const together = codes.filter((c) => (people ?? []).every((p) => all.some((r) => r.member_id === p.id && r.country === c)));
      const nameOf = (id: string) => (people ?? []).find((p) => p.id === id)?.name ?? "?";
      return text({
        family_total: codes.length,
        people: byPerson,
        everyone_has_been: together.map((c) => countryName(c)),
        trips: (trips ?? []).map((x) => ({
          country: countryName(x.country),
          from: x.start_month?.slice(0, 7) ?? "unknown",
          ...(x.end_month ? { to: x.end_month.slice(0, 7) } : {}),
          ...(x.lived ? { lived_there: true } : {}),
          ...(x.note ? { note: x.note } : {}),
          who: (x.member_ids as string[]).map(nameOf),
        })),
      });
    },
  );

  server.registerTool(
    "add_countries",
    {
      title: "Add countries we've been to",
      description: "Mark countries as visited by one or more family members (or remove them, only when asked). Countries: ISO codes or names in any language.",
      inputSchema: z.object({
        who: z.array(z.string()).min(1).describe("First names of the family members who went"),
        countries: z.array(z.string().min(1)).min(1).max(250),
        first_year: z.number().int().min(1900).max(2100).optional().describe("First time there, when it is one trip"),
        note: z.string().max(500).optional(),
        remove: z.boolean().optional().describe("Remove these countries instead (only when explicitly asked)"),
      }),
    },
    async ({ who, countries, first_year, note, remove }) => {
      const db = createAdminClient();
      const memberIds = await Promise.all(who.map((n) => memberIdByName(n)));
      const codes = [...new Set(countries.map((c) => findCountry(c)).filter((c): c is string => !!c))];
      const unknown = countries.filter((c) => !findCountry(c));
      if (remove) {
        const { error } = await db.from("visited_countries").delete().eq("family_id", familyId()).in("member_id", memberIds as string[]).in("country", codes);
        if (error) throw new Error(error.message);
        return text({ removed: codes.map((c) => countryName(c)), for: who, not_recognised: unknown });
      }
      const rows = memberIds.flatMap((member_id) =>
        codes.map((country) => ({
          family_id: familyId(),
          member_id,
          country,
          created_by: createdBy(),
          ...(first_year ? { first_year } : {}),
          ...(note ? { note } : {}),
        })),
      );
      // A year or a note updates countries already ticked; otherwise they are left as they are.
      const { error } = await db
        .from("visited_countries")
        .upsert(rows, { onConflict: "member_id,country", ignoreDuplicates: !first_year && !note });
      if (error) throw new Error(error.message);
      return text({ added: codes.map((c) => countryName(c)), for: who, not_recognised: unknown });
    },
  );

  server.registerTool(
    "add_trips",
    {
      title: "Add trips to the timeline",
      description:
        "Add dated trips (or a stretch lived somewhere) to the Travels timeline. Each trip also ticks its country on the map for everyone who went. One trip per country: a trip through Croatia and Bosnia = two trips.",
      inputSchema: z.object({
        trips: z
          .array(
            z.object({
              country: z.string().min(1).describe("ISO code or name"),
              from: z.string().regex(/^\d{4}-\d{2}$/).optional().describe("YYYY-MM; leave out when the year is unknown"),
              to: z.string().regex(/^\d{4}-\d{2}$/).optional().describe("YYYY-MM, for trips over several months"),
              who: z.array(z.string()).min(1).describe("First names of the family members who went"),
              note: z.string().max(500).optional().describe("What it was: 'Kate's wedding in Bristol', 'with Alex'"),
              lived: z.boolean().optional().describe("Lived there (studies, work, residence)"),
            }),
          )
          .min(1)
          .max(100),
      }),
    },
    async ({ trips }) => {
      const rows = await Promise.all(
        trips.map(async (x) => {
          const country = findCountry(x.country);
          if (!country) throw new Error(`Unknown country "${x.country}"`);
          return {
            family_id: familyId(),
            country,
            start_month: x.from ? `${x.from}-01` : null,
            end_month: x.from && x.to && x.to >= x.from ? `${x.to}-01` : null,
            lived: x.lived ?? false,
            note: x.note?.trim() || null,
            member_ids: (await Promise.all(x.who.map((n) => memberIdByName(n)))) as string[],
            created_by: createdBy(),
          };
        }),
      );
      const { error } = await createAdminClient().from("trips").insert(rows);
      if (error) throw new Error(error.message);
      return text({ added: trips.map((x) => `${countryName(findCountry(x.country)!)} ${x.from ?? "(year unknown)"} — ${x.who.join(", ")}`) });
    },
  );

  server.registerTool(
    "set_preschool_break",
    {
      title: "Kid off preschool for a while",
      description:
        "Say that a kid is not going to preschool until a date (holiday, trip, illness): no drop-off or pick-up is expected, planned or reminded before that day. Pass the first day back, or leave 'until' out to end the break.",
      inputSchema: z.object({
        kid: z.string().optional().describe("The kid's first name, optional when the family has one kid"),
        until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("First day back, YYYY-MM-DD"),
      }),
    },
    async ({ kid, until }) => {
      const k = await kidByName(kid);
      const { error } = await createAdminClient().from("members").update({ care_paused_until: until ?? null }).eq("id", k.id).eq("family_id", familyId());
      if (error) throw new Error(error.message);
      return text(until ? `${k.name} is off preschool until ${until} (first day back).` : `${k.name} goes back to the usual preschool routine.`);
    },
  );

  // ---- Travel journal: stays and day-by-day notes (Travels → Guide → Journal)

  server.registerTool(
    "add_journal",
    {
      title: "Write in the travel journal",
      description:
        "Add stays (a hotel or place we sleep, with arrival date and optional departure) and day notes (what we did that day) to the family's travel journal. Dates are YYYY-MM-DD. To close a stay later, call update_journal_stay.",
      inputSchema: z.object({
        entries: z
          .array(
            z.object({
              kind: z.enum(["stay", "day"]),
              date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("The day (stay: arrival date)"),
              to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Stay only: departure date, leave out while still there or unknown"),
              title: z.string().max(200).optional().describe("Short headline of the day, or the hotel's name for a stay"),
              text: z.string().max(4000).optional().describe("What we did, how it was; for a stay: area, notes"),
              place: z.string().max(200).optional().describe("Hotel, beach, restaurant..."),
              city: z.string().max(100).optional().describe("Bangkok, Phuket, Kamala..."),
              country: z.string().optional().describe("ISO code or name, default Thailand"),
              who: z.array(z.string()).optional().describe("First names, leave out for the whole family"),
            }),
          )
          .min(1)
          .max(50),
      }),
    },
    async ({ entries }) => {
      const rows = await Promise.all(
        entries.map(async (x) => {
          const country = x.country ? findCountry(x.country) : "TH";
          if (!country) throw new Error(`Unknown country "${x.country}"`);
          return {
            family_id: familyId(),
            country,
            kind: x.kind,
            entry_date: x.date,
            end_date: x.kind === "stay" && x.to && x.to >= x.date ? x.to : null,
            title: x.title?.trim() || null,
            body: x.text?.trim() || null,
            place: x.place?.trim() || null,
            city: x.city?.trim() || null,
            member_ids: ((await Promise.all((x.who ?? []).map((n) => memberIdByName(n)))) as string[]),
            created_by: createdBy(),
          };
        }),
      );
      const db = createAdminClient();
      const { error } = await db.from("journal_entries").insert(rows);
      if (error) throw new Error(error.message);
      // Each entry also puts its trip on the timeline (and ticks the country on the map).
      const onTimeline: string[] = [];
      const { data: everyone } = await db.from("members").select("id").eq("family_id", familyId());
      for (const r of [...rows].sort((a, b) => a.entry_date.localeCompare(b.entry_date))) {
        const { data: trips } = await db.from("trips").select("id, country, start_month, end_month, lived").eq("family_id", familyId()).eq("country", r.country);
        const plan = planTrip(trips ?? [], r.country, r.entry_date);
        if (plan.action === "extend") await db.from("trips").update({ end_month: plan.end_month }).eq("id", plan.id).eq("family_id", familyId());
        if (plan.action === "insert") {
          const who = r.member_ids.length ? r.member_ids : (everyone ?? []).map((m) => m.id);
          await db.from("trips").insert({ family_id: familyId(), country: r.country, start_month: plan.start_month, member_ids: who, created_by: createdBy() });
        }
        if (plan.action !== "none") onTimeline.push(`${countryName(r.country)} ${r.entry_date.slice(0, 7)}`);
      }
      return text({ trip_added_or_extended: onTimeline, added: rows.map((r) => `${r.entry_date} ${r.kind}: ${r.title ?? r.place ?? r.body?.slice(0, 40) ?? ""}`) });
    },
  );

  server.registerTool(
    "update_journal_stay",
    {
      title: "Close or change a stay",
      description: "Set the departure date (or fix the name, city or arrival) of a stay in the travel journal, found by its place or title.",
      inputSchema: z.object({
        stay: z.string().min(2).describe("Part of the hotel's name or title"),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Departure date"),
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Arrival date"),
        title: z.string().max(200).optional(),
        city: z.string().max(100).optional(),
      }),
    },
    async ({ stay, to, from, title, city }) => {
      const db = createAdminClient();
      const { data } = await db.from("journal_entries").select("id, title, place, entry_date").eq("family_id", familyId()).eq("kind", "stay");
      const n = stay.trim().toLowerCase();
      const hits = (data ?? []).filter((r) => `${r.title ?? ""} ${r.place ?? ""}`.toLowerCase().includes(n));
      if (hits.length !== 1) throw new Error(hits.length ? `Several stays match: ${hits.map((r) => r.title ?? r.place).join(", ")}` : `No stay matches "${stay}"`);
      const patch: Record<string, string> = {};
      if (to) patch.end_date = to;
      if (from) patch.entry_date = from;
      if (title) patch.title = title;
      if (city) patch.city = city;
      const { error } = await db.from("journal_entries").update(patch).eq("id", hits[0].id).eq("family_id", familyId());
      if (error) throw new Error(error.message);
      return text({ updated: hits[0].title ?? hits[0].place, ...patch });
    },
  );

  server.registerTool(
    "get_journal",
    {
      title: "Read the travel journal",
      description: "The travel journal for a country (default Thailand): stays with their dates, then the day notes, oldest first. Use it for recaps and to avoid repeating a day already written.",
      inputSchema: z.object({ country: z.string().optional().describe("ISO code or name, default Thailand") }),
    },
    async ({ country }) => {
      const code = country ? findCountry(country) : "TH";
      if (!code) throw new Error(`Unknown country "${country}"`);
      const { data, error } = await createAdminClient()
        .from("journal_entries")
        .select("id, kind, entry_date, end_date, title, body, place, city")
        .eq("family_id", familyId())
        .eq("country", code)
        .order("entry_date")
        .order("created_at");
      if (error) throw new Error(error.message);
      return text({ country: countryName(code), stays: (data ?? []).filter((r) => r.kind === "stay"), days: (data ?? []).filter((r) => r.kind === "day") });
    },
  );

  server.registerTool(
    "update_journal_entry",
    {
      title: "Correct or remove a journal entry",
      description:
        "Change a stay or day note already in the travel journal (new text, title, place, city, date, who), or remove it with delete: true (only when asked, e.g. a duplicate). Find it by id (from get_journal) or by date, plus part of its title when a day has several. Fields left out stay as they are; text replaces the whole note, so send the complete wording.",
      inputSchema: z.object({
        id: z.string().optional().describe("Entry id from get_journal"),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("The entry's current date"),
        match: z.string().optional().describe("Part of its title or place, to pick one when several share the date"),
        kind: z.enum(["stay", "day"]).optional(),
        country: z.string().optional().describe("ISO code or name, default Thailand"),
        new_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        title: z.string().max(200).optional(),
        text: z.string().max(4000).optional(),
        place: z.string().max(200).optional(),
        city: z.string().max(100).optional(),
        who: z.array(z.string()).optional().describe("First names; empty list = the whole family"),
        delete: z.boolean().optional().describe("Remove the entry. Only when explicitly asked."),
      }),
    },
    async ({ id, date, match, kind, country, new_date, title, text: body, place, city, who, delete: remove }) => {
      if (!id && !date) throw new Error("Give the entry's id or its date");
      const db = createAdminClient();
      let q = db.from("journal_entries").select("id, kind, entry_date, title, place").eq("family_id", familyId());
      if (id) q = q.eq("id", id);
      else {
        const code = country ? findCountry(country) : "TH";
        if (!code) throw new Error(`Unknown country "${country}"`);
        q = q.eq("country", code).eq("entry_date", date!);
        if (kind) q = q.eq("kind", kind);
      }
      const { data, error: findError } = await q;
      if (findError) throw new Error(findError.message);
      const n = match?.trim().toLowerCase();
      const hits = (data ?? []).filter((r) => !n || `${r.title ?? ""} ${r.place ?? ""}`.toLowerCase().includes(n));
      if (hits.length !== 1) {
        throw new Error(
          hits.length
            ? `Several entries match, pass id or match: ${hits.map((r) => `${r.id} (${r.kind} ${r.entry_date} ${r.title ?? r.place ?? ""})`).join("; ")}`
            : "No journal entry matches",
        );
      }
      const hit = hits[0];
      if (remove) {
        const { error } = await db.from("journal_entries").delete().eq("id", hit.id).eq("family_id", familyId());
        if (error) throw new Error(error.message);
        return text({ removed: `${hit.entry_date} ${hit.kind}: ${hit.title ?? hit.place ?? ""}` });
      }
      const patch: Record<string, unknown> = {};
      if (new_date) patch.entry_date = new_date;
      if (title !== undefined) patch.title = title.trim() || null;
      if (body !== undefined) patch.body = body.trim() || null;
      if (place !== undefined) patch.place = place.trim() || null;
      if (city !== undefined) patch.city = city.trim() || null;
      if (who) patch.member_ids = (await Promise.all(who.map((w) => memberIdByName(w)))) as string[];
      if (!Object.keys(patch).length) throw new Error("Nothing to change");
      const { error } = await db.from("journal_entries").update(patch).eq("id", hit.id).eq("family_id", familyId());
      if (error) throw new Error(error.message);
      return text({ updated: `${hit.entry_date} ${hit.kind}: ${hit.title ?? hit.place ?? ""}`, changed: Object.keys(patch) });
    },
  );

  // ---- Papers: contracts, insurance, warranties, IDs (family + the speaker's private ones)

  server.registerTool(
    "get_papers",
    {
      title: "Family papers",
      description:
        "The family's contracts, insurance policies, receipts kept for the warranty and IDs, plus the speaker's own private ones: who they cover, price, renewal, notice period and last day to cancel, expiry, what they cover. Deadlines of the next 90 days first. review = add yearly costs per category, what's missing in each paper, and the household (for a review of what we pay twice, gaps, what to renegotiate).",
      inputSchema: z.object({
        category: z.enum(PAPER_CATEGORY_IDS).optional(),
        include_ended: z.boolean().optional().describe("Also cancelled / replaced ones"),
        review: z.boolean().optional(),
      }),
    },
    async ({ category, include_ended, review }) => {
      const db = createAdminClient();
      const owner = mcpContext.getStore()?.profileId ?? null;
      let q = db.from("papers").select("*").eq("family_id", familyId()).order("category").order("title");
      q = owner ? q.or(`profile_id.is.null,profile_id.eq.${owner}`) : q.is("profile_id", null);
      if (category) q = q.eq("category", category);
      if (!include_ended) q = q.eq("ended", false);
      const [{ data, error }, { data: members }] = await Promise.all([
        q,
        db.from("members").select("id, name, birthdate, profile_id").eq("family_id", familyId()).order("created_at"),
      ]);
      if (error) throw new Error(error.message);
      const papers = (data ?? []) as Paper[];
      const today = stockholmDay(new Date().toISOString());
      const nameOf = (id: string) => (members ?? []).find((m) => m.id === id)?.name ?? "?";
      const out = papers.map((p) => {
        const next = deadlines(p, today);
        const renewal = p.period === "month" ? null : nextRenewal(p, today);
        return {
          id: p.id,
          title: p.title,
          category: p.category,
          provider: p.provider ?? undefined,
          reference: p.reference ?? undefined,
          covers: p.member_ids.length ? p.member_ids.map(nameOf) : "whole household",
          price: p.amount != null ? `${p.amount} ${p.currency}${p.period ? ` (${p.period})` : ""}` : undefined,
          yearly_cost: yearlyCost(p) ?? undefined,
          next_renewal: renewal ?? undefined,
          notice_days: p.notice_days ?? undefined,
          last_day_to_cancel: next.find((d) => d.kind === "cancel")?.date,
          expires_on: p.expires_on ?? undefined,
          warranty_until: p.warranty_until ?? undefined,
          summary: p.summary ?? undefined,
          details: Object.keys(p.details ?? {}).length ? p.details : undefined,
          has_document: !!p.file_path,
          private: p.profile_id ? true : undefined,
          ended: p.ended || undefined,
        };
      });
      const upcoming = upcomingDeadlines(papers, 90, today).map((d) => ({ paper: d.paper.title, what: d.kind, date: d.date, in_days: d.days }));
      if (!review) return text({ today, upcoming, papers: out });
      const perCategory: Record<string, number> = {};
      for (const p of papers) {
        const y = yearlyCost(p);
        if (y != null && !p.ended) perCategory[`${p.category} (${p.currency})`] = (perCategory[`${p.category} (${p.currency})`] ?? 0) + y;
      }
      const missing = papers
        .filter((p) => !p.ended)
        .map((p) => ({
          paper: p.title,
          missing: [
            p.amount == null && "price",
            !p.renews_on && !p.expires_on && !p.warranty_until && "renewal or expiry date",
            p.renews_on && p.notice_days == null && p.period !== "month" && "notice period",
            !p.summary && "what it covers",
          ].filter(Boolean),
        }))
        .filter((x) => x.missing.length);
      return text({
        today,
        household: (members ?? []).map((m) => ({ name: m.name, adult: !!m.profile_id, age_months: m.birthdate ? ageInMonths(m.birthdate) : undefined })),
        yearly_cost_per_category: perCategory,
        upcoming,
        papers: out,
        incomplete: missing,
      });
    },
  );

  const paperFields = {
    category: z.enum(PAPER_CATEGORY_IDS).optional().describe(PAPER_CATEGORIES.map((c) => `${c.id} = ${c.label}`).join("; ")),
    provider: z.string().max(200).optional().describe("Company or authority, e.g. Folksam, Polisen"),
    reference: z.string().max(200).optional().describe("Policy, contract or document number"),
    covers: z.array(z.string()).optional().describe("First names of the family members it covers; empty = whole household"),
    amount: z.number().min(0).optional().describe("Price per period, or the price paid for a purchase"),
    currency: z.string().length(3).optional().describe("Default SEK"),
    period: z.enum(PERIOD_IDS).optional(),
    starts_on: z.string().optional().describe("YYYY-MM-DD"),
    renews_on: z.string().optional().describe("Next renewal or end of binding period, YYYY-MM-DD"),
    notice_days: z.number().int().min(0).max(730).optional().describe("Notice period (uppsägningstid) in days, 1 month = 30"),
    expires_on: z.string().optional().describe("Expiry of an ID or fixed-term contract, YYYY-MM-DD"),
    warranty_until: z.string().optional().describe("End of warranty, YYYY-MM-DD (Swedish reklamationsrätt: purchase + 3 years)"),
    summary: z.string().max(4000).optional().describe("What it covers, 3-6 short lines, in the user's language"),
    details: z.record(z.string(), z.string()).optional().describe('Key terms, e.g. {"Självrisk": "1 500 kr", "Reseskydd": "45 dagar"}'),
  };

  async function paperRow(f: { [K in keyof typeof paperFields]?: unknown } & { covers?: string[] }) {
    const row: Record<string, unknown> = {};
    for (const k of ["category", "provider", "reference", "amount", "period", "starts_on", "renews_on", "notice_days", "expires_on", "warranty_until", "summary", "details"] as const) {
      if (f[k] !== undefined) row[k] = f[k] === "" ? null : f[k];
    }
    if (typeof f.currency === "string") row.currency = f.currency.toUpperCase();
    if (f.covers) row.member_ids = await Promise.all(f.covers.map((n) => memberIdByName(n)));
    return row;
  }

  server.registerTool(
    "add_paper",
    {
      title: "Add a paper",
      description:
        "File a contract, insurance policy, receipt kept for the warranty or ID in the family's papers (Me → Papers). Read the document the user sent and fill every field you can; only use dates and amounts from the document. private = only the speaker sees it (their own work contract, pension…). The document itself can be attached in the app. Call get_papers first to avoid duplicates.",
      inputSchema: z.object({ title: z.string().min(1).max(200).describe("Short name, e.g. 'Home insurance'"), private: z.boolean().optional(), ...paperFields }),
    },
    async ({ title, private: priv, ...fields }) => {
      const db = createAdminClient();
      const { data: same } = await db.from("papers").select("id").eq("family_id", familyId()).ilike("title", title.trim()).eq("ended", false).limit(1);
      if (same?.length) throw new Error(`There is already a paper called "${title}". Use update_paper, or a more specific title.`);
      const { error } = await db.from("papers").insert({
        family_id: familyId(),
        profile_id: priv ? ownerId() : null,
        title: title.trim(),
        ...(await paperRow(fields)),
        created_by: createdBy(),
      });
      if (error) throw new Error(error.message);
      return text(`Added "${title}" to ${priv ? "your private papers" : "the family's papers"}. The PDF can be attached in the app (Me → Papers).`);
    },
  );

  server.registerTool(
    "update_paper",
    {
      title: "Update a paper",
      description:
        "Change a paper found by title (or id from get_papers): new price at renewal, new renewal date, notice period, coverage… details are merged with the existing ones. ended = cancelled or replaced (kept, no more reminders).",
      inputSchema: z.object({ paper: z.string().describe("Title or id"), title: z.string().min(1).max(200).optional(), ended: z.boolean().optional(), ...paperFields }),
    },
    async ({ paper, title, ended, ...fields }) => {
      const db = createAdminClient();
      const owner = mcpContext.getStore()?.profileId ?? null;
      let q = db.from("papers").select("id, title, details").eq("family_id", familyId());
      q = owner ? q.or(`profile_id.is.null,profile_id.eq.${owner}`) : q.is("profile_id", null);
      const { data } = await q;
      const rows = data ?? [];
      const n = paper.trim().toLowerCase();
      const hit = rows.find((r) => r.id === paper) ?? rows.find((r) => r.title.toLowerCase() === n) ?? rows.find((r) => r.title.toLowerCase().includes(n));
      if (!hit) throw new Error(`No paper called "${paper}". Papers: ${rows.map((r) => r.title).join(", ") || "none"}`);
      const row = await paperRow(fields);
      if (fields.details) row.details = { ...(hit.details as Record<string, string>), ...fields.details };
      if (title) row.title = title.trim();
      if (ended !== undefined) row.ended = ended;
      const { error } = await db.from("papers").update({ ...row, updated_at: new Date().toISOString() }).eq("id", hit.id).eq("family_id", familyId());
      if (error) throw new Error(error.message);
      return text(`Updated "${hit.title}": ${Object.keys(row).join(", ")}.`);
    },
  );

  server.registerTool(
    "add_expense",
    {
      title: "Log a shared expense",
      description:
        "Log something one adult paid for the family (Home → Expenses); the app keeps who owes whom. Split: the family's usual split by default (50/50 unless they set e.g. 60/40); split_among = only these people, equally; shares = an explicit split by first name, as percentages or amounts ({\"Guillaume\": 50, \"Jenny\": 39}). settlement = true logs a payback instead: paid_by gave the amount to the single person in split_among. Returns the new balance.",
      inputSchema: z.object({
        title: z.string().min(1).max(200).describe("Short, e.g. 'Toilet paper', 'Plumber'"),
        amount: z.number().positive(),
        currency: z.string().length(3).optional().describe("Default SEK"),
        paid_by: z.string().optional().describe("First name; default the speaker"),
        split_among: z.array(z.string()).optional().describe("First names it was for, split equally; default the usual split between all adults"),
        shares: z.record(z.string(), z.number().min(0)).optional().describe("Uneven split by first name: percentages or amounts"),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("YYYY-MM-DD, default today"),
        settlement: z.boolean().optional(),
      }),
    },
    async ({ title, amount, currency, paid_by, split_among, shares, date, settlement }) => {
      const db = createAdminClient();
      const { data: people } = await db.from("members").select("id, name, profile_id").eq("family_id", familyId());
      const adults = (people ?? []).filter((m) => m.profile_id);
      const owner = mcpContext.getStore()?.profileId;
      const payer = paid_by ? await memberIdByName(paid_by) : adults.find((m) => m.profile_id === owner)?.id;
      if (!payer) throw new Error(`Who paid? Adults: ${adults.map((m) => m.name).join(", ")}`);
      let weights: Record<string, number> | null = null;
      if (shares && !settlement) {
        weights = {};
        for (const [n, w] of Object.entries(shares)) weights[(await memberIdByName(n)) as string] = w;
      } else if (!split_among?.length && !settlement) {
        // The family's usual split (Expenses → Usual split); empty = equal.
        const { data: st } = await db.from("expense_settings").select("shares").eq("family_id", familyId()).maybeSingle();
        const usual = (st?.shares ?? {}) as Record<string, number>;
        if (Object.keys(usual).length && !isEqual(usual, adults.map((m) => m.id))) weights = usual;
      }
      const among = weights
        ? Object.keys(weights).filter((id) => weights![id] > 0)
        : split_among?.length
          ? await Promise.all(split_among.map((n) => memberIdByName(n) as Promise<string>))
          : adults.map((m) => m.id);
      if (!among.length) throw new Error("Nobody to split it between.");
      if (settlement && among.length !== 1) throw new Error("A payback goes to exactly one person: set split_among to them.");
      const { error } = await db.from("expenses").insert({
        family_id: familyId(),
        title: settlement ? "Paid back" : title.trim(),
        amount: Math.round(amount * 100) / 100,
        currency: (currency ?? "SEK").toUpperCase(),
        paid_by: payer,
        split_among: among,
        shares: weights,
        spent_on: date ?? workToday(),
        settlement: !!settlement,
        created_by: createdBy(),
      });
      if (error) throw new Error(error.message);
      const { data: all } = await db.from("expenses").select("amount, currency, paid_by, split_among, shares").eq("family_id", familyId());
      const name = (id: string) => (people ?? []).find((m) => m.id === id)?.name ?? "?";
      const owes = settleUp(all ?? []).map((x) => `${name(x.from)} owes ${name(x.to)} ${x.amount} ${x.currency}`);
      return text(`Logged. Balance: ${owes.join("; ") || "all square"}.`);
    },
  );

  server.registerTool(
    "get_expenses",
    {
      title: "Shared expenses and who owes whom",
      description: "The balance between the adults (who owes whom, to settle up) and the shared expenses of the last `days` days (default 60).",
      inputSchema: z.object({ days: z.number().int().min(1).max(730).optional() }),
    },
    async ({ days }) => {
      const db = createAdminClient();
      const [{ data: people }, { data: all }] = await Promise.all([
        db.from("members").select("id, name").eq("family_id", familyId()),
        db.from("expenses").select("title, amount, currency, paid_by, split_among, shares, spent_on, settlement").eq("family_id", familyId()).order("spent_on", { ascending: false }),
      ]);
      const name = (id: string) => (people ?? []).find((m) => m.id === id)?.name ?? "?";
      const since = new Date(Date.now() - (days ?? 60) * 86400000).toISOString().slice(0, 10);
      return text({
        owes: settleUp(all ?? []).map((x) => ({ from: name(x.from), to: name(x.to), amount: x.amount, currency: x.currency })),
        expenses: (all ?? [])
          .filter((e) => e.spent_on >= since)
          .map((e) => ({
            date: e.spent_on,
            title: e.settlement ? `${name(e.paid_by)} paid ${name(e.split_among[0])} back` : e.title,
            amount: Number(e.amount),
            currency: e.currency,
            paid_by: name(e.paid_by),
            for: e.split_among.map(name),
            split: e.shares ? Object.fromEntries(Object.entries(e.shares as Record<string, number>).map(([id, w]) => [name(id), w])) : "equal",
          })),
      });
    },
  );
}
