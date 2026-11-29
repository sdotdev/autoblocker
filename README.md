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

## Platforms

Web works from any machine. iOS builds need macOS with Xcode, or Exact Build in the cloud.
Per Exact's notifications package, scheduled notifications are handed to the OS on iOS and macOS, so they arrive with the app closed (not yet tried on a device); on the web they only
fire while the page is open.
