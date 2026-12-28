# Miu Cursor

[Tiếng Việt](README.md) | **English**

Turns your mouse pointer into a small animal that lives on your desktop. It follows the pointer, swipes when you click,
somersaults when you scroll, clings on while you drag, stalks buttons, types along with you, gets dizzy when you shake
the mouse, and falls asleep when you leave it alone.

Choose from 25 looks: 12 cats, plus dogs, shibas, foxes, rabbits, bears and hamsters.

| OS | Requirements | Status |
| --- | --- | --- |
| Linux | An **X11** session (on Ubuntu, pick "Ubuntu on Xorg"). Wayland does not let apps track the mouse across the whole screen | Used daily |
| Windows | 10 or later | Starts and draws correctly on GitHub's test machine; **mouse interaction not tested yet** |
| macOS | 13 or later, Intel or Apple Silicon | Starts and draws correctly on GitHub's test machine; **mouse interaction not tested yet** |

The app's interface is in English and Vietnamese. It follows your system language; you can change it at the top of Settings.

## Running

```sh
pnpm install
pnpm tauri dev                 # run in development
pnpm tauri build               # package for the current OS, into src-tauri/target/release/bundle
pnpm test                      # engine tests
```

To try it in a browser, run `pnpm dev` and open http://localhost:1430/playground.html. Add `?yaw=0.9&t=0.2&coat=muop` to
lock the direction, freeze the frame and change the coat.

Ctrl+Alt+M (⌃⌥M on macOS) turns the pet on or pauses it. Everything else is in the tray icon menu.
`miu-cursor --settings` starts the app with the settings window open.

The macOS version has to be built on macOS. `.github/workflows/build.yml` builds for all three systems on GitHub, and
runs the app for 15 seconds on Windows and macOS (see `smoke.png` in the run's Artifacts).

## Platform notes

- **Windows**: the app replaces the system pointers with blank ones, so a second `miu-cursor` process runs only to put
  them back if the app is killed. If you ever lose your pointer, start the app again, or sign out and back in. The real
  pointer is meant to return over Start, Task View, UAC prompts and the lock screen. The installer is not code-signed,
  so SmartScreen may warn you: choose More info → Run anyway.
- **macOS**: the pointer is hidden through a private Apple API (`SetsCursorInBackground`), so the app cannot go on the App
  Store and a future macOS release may break it. Builds are ad-hoc signed: the first time you open the app, go to System
  Settings → Privacy & Security → Open Anyway. No Accessibility permission is needed.

## Keeping the pet visible in the GNOME Overview (Super key)

GNOME Shell hides all floating windows while the Overview is open. An app cannot prevent that by itself, so this needs a
small extension (GNOME 46):

```sh
pnpm extension:install           # skip this if you installed the .deb
# Press Alt+F2, type r, then Enter to reload GNOME Shell (X11)
gnome-extensions enable miu-cursor@nham
```

Without the extension, the pet disappears while the Overview is open and the real pointer comes back.

## Project layout

- `src/engine/` – plain TypeScript that knows nothing about Tauri
  - `pose.ts` poses, `clips.ts` the individual actions, `render.ts` the 2.5D skeleton → Canvas 2D
  - `coats.ts` species and coats, `brain.ts` picks actions and handles movement, `shake.ts` detects shaking, `yarn.ts`
    the ball of yarn, `sounds.ts` synthesized sounds
- `src/app/` – pet window, settings window, playground
- `src-tauri/src/desktop/` – native code. Each OS has its own `Desktop` with the same functions: `x11.rs` (with
  `x11_cursor.rs`, which works out the pointer type from its image), `windows.rs` and `macos.rs`; shared types are in
  `mod.rs`
- `gnome-extension/` – the extension that keeps the pet visible in the Overview

To add an action, add an entry to `CLIPS` and call it from `Brain.choose`. To add a coat, add an entry to `COATS`. To add
a species, add an entry to `ANIMALS` (ears, tail, muzzle and voice).

## Privacy

The app only counts **how many** keys you press, so the pet can type along. It never reads or stores which keys they are.
It makes no network connections.

## Debugging

On Linux, `MIU_DEBUG=1 miu-cursor` prints the pointer's name and type each time it changes.
