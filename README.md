# Auto Time-Blocker

A time-blocking app that plans your week, then re-plans it whenever the day goes off-script.
One tap on **Running over** and everything after now is rebuilt. Missed work rolls forward
quietly; nothing turns red. Built with [Exact](https://github.com/expo/exact).

- `app/` is the Exact app. `app/engine/` is the scheduler: plain TypeScript, no UI imports,
  deterministic, covered by scenario tests.
- `exact-framework/` is a local checkout of `expo/exact`. It is not committed.

## Set up

```sh
git clone https://github.com/expo/exact exact-framework
bun exact-framework/scripts/exact.mjs setup      # once; a few minutes
cd app
bun exact.mjs --help                             # creates .exact/checkout, the link to the checkout
npx skills experimental_install                  # restores the taste-skill from skills-lock.json
```

## Work

```sh
cd app
bun test engine          # scheduler scenarios
bun exact.mjs web        # dev server at http://127.0.0.1:8765/
bun exact.mjs verify     # build, run app.test.contract, check light/dark and widths
```

## What it does

- **Running over**: one tap and everything after now is re-planned. Travel and relax time give way first, a fixed
  class never moves, and sleep is never cut: work that does not fit rolls to tomorrow, without a red mark.
- **Why is this here?** Every block says why, in plain words ("Moved because Maths ran 15 minutes over.").
- **Homework**: subject, due date and a rough size. The planner finds the slot.
- **Tomorrow**: the night-before preview with one "Looks good" tap.
- **Reminders** (off until asked): a check-in after each class, "still on this?" when a block ends, the preview, and
  wind-down. Capped at four questions a day.
- Everything is stored in SQLite on the device. No account, no server.

Not in yet: goals have a planner and tests but no screen, there is no calendar import, and cloud sync is not built.

## Deploy (Vercel)

`site/` is the static web build. The root `vercel.json` points Vercel at it (no build step) and routes the app's pages, so import the repo root. After changing `app/`:

```sh
./scripts/build-site.sh   # rebuild site/ from app/
git add site && git commit && git push
```

## Platforms

Web works from any machine. iOS builds need macOS with Xcode, or Exact Build in the cloud.
Per Exact's notifications package, scheduled notifications are handed to the OS on iOS and macOS, so they arrive with the app closed (not yet tried on a device); on the web they only
fire while the page is open.
