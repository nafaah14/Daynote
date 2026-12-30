# Daybook — Agent Instructions

Daybook is a personal PWA: one shell, many modules (to do, lists,
notes, payments, expenses, stock, roster, overtime, org structure, tools, …). Vite + React 19 on Cloudflare Pages, with its own
API (Pages Functions, Hono) and data in Cloudflare D1 — moved off Firebase in
v1.0.0, see README → Cloud. `README.md` is the architecture reference — read
it before structural work.

## Commands

```bash
npm run dev      # vite dev server
npm test         # vitest run
npm run lint     # oxlint
npm run build    # vite build -> dist/
npm run pages    # build + wrangler pages dev (functions + local D1) on :8788
npm run db:migrate:local   # apply migrations/ to the local D1
npm run db:migrate:remote  # apply migrations/ to the live D1 (daynote)
```

Run `npm test` and `npm run build` before committing anything non-trivial.

## Architecture rules (non-negotiable)

- **Modules import from `core`. `core` never imports from modules. Modules
  never import each other.** Cross-module needs go through `links`
  (`[{ rel, id }]`), type strings, or `core` helpers (e.g. `core/people.js`).
- Two tiers: integrated modules (`src/modules/`) share the record envelope;
  hosted apps (`src/hosted/`) share only the shell and own their data.
- Navigation: a left sidebar (`core/shell/Sidebar.jsx`) lists the modules in the
  groups of `NAV_GROUPS` (registry.js); unlisted modules land under "More". Open beside
  the page from 1000 px; on a phone it slides in (menu button, or swipe from the left
  edge) and the bottom bar stays. Sidebar colours are `--side-*` tokens per theme;
  styles that differ only light vs dark use `[data-tone="dark"]` (Dark and Midnight).
- Module screens share one look (`core/ui/kit.jsx`): count `Tiles` that filter, `Section` headings,
  `ItemCard`s (round tick or `lead` badge, title, meta, actions), `ChipFilter`, and the `AddBar` that
  floats above the bottom bar (type + Enter = quick add, its button = the full form with the text
  passed as `initialTitle`). Its field, and a sheet's title, is `OneLine` (a one-row textarea): above a
  one-line `<input>` Chrome on Android shows its passwords / cards / addresses bar, whatever autocomplete says.
  To do gives it a `WhenTray` (core/ui/when.jsx, "Remind me"). To do, Lists, Links, and Notes use it; new list
  screens should too, rather than SectionLabel + Row + Fab.
- A module is a default-exported manifest from `src/modules/<id>/index.jsx`
  (`id, title, icon, accent, tier, routes, today, renderRef, search,
  quickActions`). Register it in `src/registry.js` only — don't edit existing
  screens to add a module.
- One record envelope, one table: D1 `records` (user_id, id, body JSON) with `type`
  (`module.entity`), `title`, `dueAt`, `data`, `deletedAt` (always soft
  delete), `schemaVersion`, `links`.
- DB access goes through the adapter seam (`src/core/db/`: repo.jsx, cloud.js);
  modules never call the API directly. Small per-user documents (PIN check, MV
  Network backup, File Organizer) go through `getDocument` / `writeDocuments`
  in cloud.js; the server allows only the collections in `DOC_COLS`.
- Every server decision is made in `functions/` with the session cookie
  (`functions/_lib/session.js`, `currentUser`); never trust a uid from the browser.
- `wrangler.toml` is the Pages project's config (D1 binding, plain vars); a
  plain variable set only in the dashboard is ignored. Schema changes are new
  files in `migrations/` — never edit one that has been applied remotely.
- Notifications: no in-app timers (unreliable in PWAs). Reminders are sent by
  the scheduled worker in `workers/send-reminders`.
  One notification per thing: an event the worker also pushes carries the worker's `tag` and, when it
  always pushes it, `sent` (`pushEvent`, core/notify), so the open app stays quiet on a device the push reaches.
  A task with an open reminder that came due isn't also told as overdue (`lateToTell`).
- **To do** (`src/modules/todo`, v1.54) joined Reminders and Tasks into one page; the records stayed as they were. `items.js` `compose` reads
  `reminders.task` and `tasks.task` as items: a task and the reminders linked to it (`links` rel `task`) are one. A new item is one `reminders.task`
  record (the launcher's widget shows those), with steps, tag, Important (`data.priority`) and details on it; `saveItem` makes it a task only for a
  due day of its own or a second reminder. Finishing goes through `finish` (act.js) everywhere, never a bare `doneAt`: all of the item, or on to its
  next date when it repeats. `/reminders` and `/tasks` redirect (`Moved`): sent notifications, the worker and the launcher still use them.
- A reminder's notification has Done and Snooze (30 min / 1 hour): `public/sw.js` → `POST /api/reminders/act`
  (`functions/_lib/reminderAct.js`). Tapping it opens `/todo?due=<id>` (`DueSheet`, more times). The rules are
  `src/modules/todo/act.js`, shared by app, API and worker; a snooze is `data.alarmSnoozeUntil` for every reminder.
  A change there needs the worker deployed too (`cd workers/send-reminders && npx wrangler deploy`).

## Layout

```
src/core/        shared: db, ui (tokens.css), shell, notifications, map, people.js, crypto
src/modules/     integrated modules
src/hosted/      hosted apps (own their data)
src/registry.js  the module list — the one place modules are wired in
functions/       Cloudflare Pages Functions (assistant, Drive OAuth + scan)
workers/         scheduled Cloudflare worker (send-reminders)
design-reference/ visual references
```

## Workflow conventions

- **Bump the version in `package.json` with every notable change** (minor for
  features, patch for fixes). It is shown in Settings → About next to the
  build id (`YYYYMMDD-HHMM` UTC); when checking whether a fix is live, compare
  the build id, not just the version. Add a `CHANGELOG.md` entry when asked.
- **Payroll / Overtime / HRMS work must be verified against real source
  data**: reproduce the source system's own published totals and pin them in a
  fixture test. Never "fix" from markup pattern-matching alone. State plainly
  what was verified end-to-end versus only at unit level — the user tests in
  the browser themselves.
- Match surrounding code style; keep comments sparse and in the file's voice.
- Commit messages: short imperative summary in the existing style
  (e.g. "Add Expenses module — ledger pages in MVR for monthly and trip
  spending").

## Deploy

`origin` is `github.com/nafaah14/Daynote`, branch `main`. Pushing to `main`
deploys to Cloudflare Pages (`https://daynote-bvc.pages.dev`). Only commit or
push when the user asks.

## Secrets and files not to touch

- `.env`, `.dev.vars`, `workers/send-reminders/.dev.vars` are gitignored —
  never commit or print them. `.env.example` documents the keys.
- `body1.json` / `body2.json` are gitignored scratch files.
- Secrets live in the Cloudflare dashboard, not in the repo: Pages
  (`ANTHROPIC_API_KEY`, `GOOGLE_CLIENT_SECRET`, `OAUTH_STATE_SECRET`) and the
  send-reminders Worker (`VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`). Plain values
  (`GOOGLE_CLIENT_ID`, `GOOGLE_REDIRECT_URI`, `FIREBASE_API_KEY`) are in
  `wrangler.toml`.

## Known state

- `src/modules/fileOrganizer/` is intentionally **not** registered on the
  Dashboard (`dashboardRegistry.js`) until the user gives an explicit go-ahead.
  Phase 2 (Drive scan) also depends on the user's Google Cloud / Cloudflare
  setup — ask where that stands before debugging "it doesn't work".
- The Firebase project stays only for the first sign-in after the move (the
  account came over without a password; `checkWithFirebase` in
  functions/api checks it once and stores our own hash). Once every account has
  `users.password_hash`, `FIREBASE_API_KEY` and that function can go.

## Scope

Work inside this repo. A sibling project, `DB-Panel-Designer`, lives at
`C:\Users\salaf\Documents\2.VS Code\DB-Panel-Designer` with its own
`CLAUDE.md`; don't mix the two.

## Finance: the finance rule (always)

Money moved between the owner's own accounts, paying a credit card included, shows on **both**
accounts: it never just leaves one, and is never spending or income. Keep track of the money.

- `src/modules/finance/settle.js` is the one place that says what isn't settled (other account
  unknown, card unknown, the other statement doesn't show it), where statement balances don't
  follow, and what's counted but not on a statement. Unsettled moves stay pinned on Finance
  (`Pinned.jsx`) until settled, and `workers/send-reminders` pushes each once. Never hide one by age.
  Only the owner takes one off the card (its ✕, `data.unpinned`); it stays unsettled, and the card
  says how many are closed with **Show** to bring them back.
  Two sides are matched by the transfer's own number first (`transferRef`, Favara), then by amount
  and day — never with money that carries another person's name. A change to how this is worked
  out bumps `CALC` (finance/index.jsx) so stored transactions are redone.
- Ask Claude (`functions/_lib/financeCheck.js`, `POST /api/finance/check`): Claude only proposes;
  each fix is applied by the app when accepted. Statement rows are never removed, and a balance is
  only set to a figure the owner typed. It gets the rows since the last statements, not all history.

## Finance: credit card payments (`markCardPayments`, `arrivals` in balance.js)

A move that reaches a credit card is a **Credit card payment** (`cardpay`): `data.toCard` on both sides, worked out on load,
never stored as `cat`, and never spending (still `own`). In the category pickers (Txn, Phone) it means own + the card as `other`.
A transfer in USD has no MVR until a statement shows it: use `mvrOf` (never `d.mvr ?? 0`) and pass `settings` to `movesOf`; the
two sides and the statement rows also match on the USD amount. A bank message names a card by number only (`farKey`). Filtering
Transactions by an account also lists what reached it from your others before its own statement does (`arrivals`, `virtual`).

**What's still to pay** (`cards.js`, `CardOwed.jsx`): a card runs by statement (closes on its statement day, `data.stDay` on the
account, else the last statement's, else the 10th), to be paid by the end of the month it closes in. Payments clear the oldest
purchases first, any amount: worked out backwards, as the newest purchases that add up to what's owed (`cardStatus`), so it always
agrees with the balance and nothing is stored. Transactions filtered by a card shows the statements (`?bill=<closing day>` lists
one) and **Still to pay** whatever month is picked.

## Finance: numbers and ties (`ties.js`, `Txn.jsx`, `SettleActs.jsx`)

Every transaction has a short number (`#7K3QF`, `fin.refs`): worked out from the record's id, never stored; searching
for it finds it in any month. `tiesOf(fin)` says what each belongs with (move, pays / paidBy, cancels), shown in the
list and under **Tied to** in the transaction (`Txn.jsx`). A move tied by hand is `data.moveWith` on both sides and
always beats the matching (`tiedPairs`); `data.apart` lists pairs that must not be matched again. Any change to a tie goes
through ties.js, which leaves the other side pinned rather than counted. `unsettled` (settle.js) also lists `differ`,
`gone`, `twice` and `turned`. Money in / out is changed only through `turnRound`, after a confirmation: `readDir` keeps
what the bank said, and one on a statement stays pinned until `turnOk`.

## Finance: Owed, and monthly payments that follow the bank (`debts.js`, `payties.js`, `Owed.jsx`)

- `finance.debt`: money to get back (`get`) or return (`give`); the record alone says which transactions are in it
  (`txnId`, `paid`). `applyDebts` works out `myMvr` / `owed` on load, like split.js. Repayments are asked about, never tied
  alone.
- A `payments.item` with `data.match` (names, `any`) follows the bank: `syncPay` makes or joins its `payments.tx` entries
  (`data.txns`, `auto`) and must change nothing when run twice. Entries the owner typed are joined (also several
  transfers written as one), never changed or doubled. It runs from FinanceScreen and `raiseEvents`, only after a full sync.
- A transaction in either is never cancelled out against the same amount the other way (`passPairs`).
- The month sums are `core/paymentsLedger.js`, shared with the Payments module.

## Finance: the phone's home screen (Glass Launcher)

`functions/_lib/phoneAdd.js` (waiting bank messages) and `quickAdd.js` (its own Add pop-up: `GET /api/finance/quick`,
`POST /api/finance/add`, which answers `{ twin }` until sent with `force`). `/finance?phone=1` opens the From your phone review (To add widget). What a typed transaction is stored as lives
in `src/modules/finance/entry.js`, shared by QuickAdd (store.js) and the server: change it there.

## Finance: transfers from BML's app (`readNotice` in parse.js, `noticeGap` in match.js)

BML only notifies about transfers in its app (card payments come as SMS). Glass Launcher (`notify/BankNotices.kt`) sends those
notifications, with the time they came, to `POST /api/finance/notices` (its session, no phone key); the server writes the time into
the text (`noticeText`) and they wait with the SMS. They carry no number: a statement row joins by account, way, amount and time
(within 60 min; the nearest). One naming another of your accounts (`far`) is both sides of a move at once (`other`).
If BML changes its wording, change `readNotice` here and `BankWords` in the launcher.

## Finance: settings (`SettingsPage.jsx`, `/finance/settings?s=section`)

A screen of its own, not a pop-up: sections down the side on a computer, a list then the section
on a phone. New Finance options go in one of its sections. Places are combined / taken apart in
`SettingsPlaces.jsx` (`combinePlaces`, `splitPlace`): only the shown name changes, `party` keeps
the bank's words. Categories are `SettingsCats.jsx`: spending and money in apart, under their groups, combined ones in
their own list to take apart; each sheet saves its own change. A sheet keeps the category it opened with (combining takes
it off the live list before the sheet closes).

## Finance on a phone

Filters (Transactions, Reports) are folded under a **Filters** button below 900 px (`.fin-finder`, `.fin-filter-btn`), with
what's on shown as chips / one line. By account is a two-line list there (`.fin-by-phone`), a table on a computer. In From
your phone a message can be Between my accounts with the account at its other end: picks go to `planImport` as `decided`,
before moves are matched, so the other side follows.

## Finance: split bills and paying for someone (`split.js`, `SplitSheet.jsx`)

The payment has `data.split` ('share' | 'theirs'), each transfer paying it back `data.paysFor`
(an id, or a list when it pays back several — read it with `paysForOf`; `linkSplit` works out what a
save writes, and the sheet previews with the same code).
`myMvr` is worked out on load, never trusted from storage. Totals of spending and money in use
`countedOf`; balances and a row's own amount use `mvrOf` (the money did move).
