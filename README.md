# Scripto

**A lightweight screenwriting studio for macOS, Windows, Linux and Android.**

Scripto keeps the formatting out of your way so you can stay with the story. It is an original, local-first screenwriting app built with **Rust + Tauri 2** and a small **React + TypeScript** interface. The macOS app is about **6.4 MB**, and there is no account, cloud, subscription or telemetry.

![Scripto library](docs/screenshots/library-light.png)

| Write | Outline |
| --- | --- |
| ![Editor](docs/screenshots/editor-light.png) | ![Outline](docs/screenshots/outline-light.png) |
| **Breakdown** | **Preview & export** |
| ![Breakdown](docs/screenshots/breakdown-light.png) | ![Preview & PDF export](docs/screenshots/preview-light.png) |
| **Night desk** | **On Android** |
| ![Dark editor](docs/screenshots/editor-dark.png) | ![Mobile editor](docs/screenshots/editor-mobile.png) |
| **Android outline** | **PDF saved on Android** |
| ![Mobile outline](docs/screenshots/outline-mobile.png) | ![PDF saved on Android](docs/screenshots/pdf-saved-mobile.png) |

---

## What it does

### Write

- Automatic screenplay formatting for eight elements: **Scene heading, Action, Character, Dialogue, Parenthetical, Transition, Shot** and **General text**.
- Industry-style page setup: US Letter, Courier 12 pt, 1.5″ left margin, 1″ right margin, 54 lines per page.
- **Enter** moves naturally from Scene heading → Action, Action → Action, Character → Dialogue → Character, Parenthetical → Dialogue, Transition → Scene heading.
- **Tab / Shift+Tab** cycles the current block through every format.
- Type `INT.`, `EXT.` or `INT./EXT.` on an empty line to create a scene heading, `>` to create a transition, or an ALL-CAPS name + Enter to turn an Action line into a Character cue with dialogue underneath.
- **Backspace** at the start of an empty block removes it; at the start of text it merges upward (without ever swallowing dialogue into a cue).
- Paste a multi-line script or Fountain scene into any block and Scripto sorts it into scene headings, action, cues, parentheticals and dialogue.
- Scene navigator with parsed `INT./EXT.`, location, time of day and synopsis preview.
- Undo/redo, focus mode, automatic scene-number gutter, active-element label, live page/word/scene count and a rough runtime.
- **Title page editor** with live preview: title, logline, author, credit line, based-on, draft/date and contact block.

### Outline

- Every scene heading becomes an **index card**, automatically.
- Each card shows the parsed setting, a page reference, who speaks in the scene and an editable synopsis.
- **Open scene** jumps straight back to that heading in Write.

### Breakdown

- At-a-glance stats: pages, rough screen time, scenes, speaking roles and locations.
- **Speaking roles** ranked by words spoken, with lines, scenes and a share bar.
- **Scene breakdown** table: scene, setting, time, who speaks and page span.
- Cast names are grouped sensibly, so `HARBOUR` and `HARBOUR (V.O.)` count as one role.

### Save to PDF

- **Preview & export** shows the real paginated pages, scaled to fit. The preview and the PDF use the same layout rules, in points, on 612 × 792 pt pages.
- **Save as PDF** opens the native save dialog and writes a print-ready PDF from Rust.
- Title page is optional and can be toggled from Preview or Title page.
- Layout details: US Letter, built-in Courier 12 pt (bold for headings/cues/transitions, italic for parentheticals), page numbers top-right, `(CONT'D)` cues when dialogue crosses a page, orphan/widow and stranded-heading protection, inner blank lines preserved.
- Also exports **Fountain** (`.fountain`) and a lossless **Scripto backup** (`.scripto`, plain JSON).
- Text exports and imports follow the same native flow on every platform. On Android the save/open dialogs return `content://` URIs, which Scripto writes and reads through the Android content resolver.

### Library

- Cover for each script in the template's accent colour, with a rendered miniature of the opening page.
- Search across titles, loglines, authors and formats; sort by last edited, title or page count.
- Rename, duplicate (with remapped block ids and scene synopses), delete with confirmation, restore the sample at any time.
- New-script templates: Feature film, Short film, TV pilot, Stage play and Blank script, each with its own default credit line and cover colour.
- Import `.fountain`, `.scripto`, `.json` or `.txt` scripts.
- First launch includes a complete short-film sample, **The Last Ferry** (9 scenes, 5 script pages), which you can edit or delete.

### Everywhere

- **Daylight** and **Night desk** themes. Follows the system by default; the toggle remembers your choice.
- Responsive layouts: desktop uses a scene rail and full paper sheet; phones get a bottom tab bar, horizontally scrolling format chips, touch-sized targets and full-screen Preview.
- **Local-first.** Projects are plain JSON files on your device. Nothing leaves the machine.
- Autosave every 450 ms, plus explicit flushes on Back, window close, Cmd+Q / Ctrl+Q and when the app goes to the background.

---

## Ready-built artifacts on this Mac

These are in [`release/`](release/) (git-ignored, but present in the project folder):

| Platform | File | Notes |
| --- | --- | --- |
| macOS (Apple Silicon) | `release/Scripto.app` | 6.4 MB app bundle. Open or drag to Applications. |
| macOS (Apple Silicon) | `release/Scripto_0.1.0_arm64.dmg` | Drag-to-Applications disk image. |
| Android | `release/Scripto_0.1.0_arm64.apk` | Release APK signed with a local upload key, 8.9 MB, Android 7.0+ (API 24+), arm64-v8a. |

> The macOS builds are ad-hoc signed and **not notarized** (no Apple Developer ID was used). They run locally; for distribution to other Macs, sign with a Developer ID and notarize. Likewise, the Android APK uses a local upload key — create your own before publishing to Google Play.

**Not built locally:** Windows and Linux installers (this is a Mac). The same Tauri project builds them, and `.github/workflows/build.yml` does all three desktops plus Android when run in GitHub Actions.

---

## Run it

### macOS / Windows / Linux (desktop)

```bash
npm install
npm run app:dev        # Tauri dev window with hot reload
```

Useful checks:

```bash
npm test               # Vitest: pagination, Fountain, breakdown, normalisation
npm run build          # type-check + production web bundle
cd src-tauri && cargo test --lib   # Rust: PDF layout/rendering unit tests
```

### Build the desktop app

```bash
# macOS: just the .app (fast, no Finder automation required)
npm run app:build:app
npm run make:dmg       # creates release/Scripto_0.1.0_<arch>.dmg + copies the .app

# Any desktop OS: full Tauri bundle
npm run app:build
```

- **macOS full bundle:** Tauri's stock DMG step drives Finder over AppleScript. If Terminal is not allowed to control Finder, `npm run app:build` creates `Scripto.app` and then fails only on the DMG. Use `npm run app:build:app && npm run make:dmg` instead; that DMG script uses `hdiutil` only.
- **Windows:** run `npm run app:build` on Windows. Tauri needs WebView2 (built into Windows 10/11) and the Microsoft C++ Build Tools. Output: MSI and NSIS installers under `src-tauri/target/release/bundle/`.
- **Linux:** install the Tauri prerequisites for your distro (WebKitGTK 4.1, `libxdo-dev`, `libssl-dev`, `librsvg2-dev`, `libayatana-appindicator3-dev` and build tools), then run `npm run app:build`. Output: `.deb`, `.rpm` and/or AppImage under `src-tauri/target/release/bundle/`.

### Android

Local toolchain used for the included APK:

- JDK 17 (`JAVA_HOME`)
- Android SDK with `platforms;android-37.0`, `build-tools;37.0.0`, `platform-tools` and NDK `28.2.13676358` (`ANDROID_HOME`, `NDK_HOME`)
- Rust targets: `aarch64-linux-android` (add `armv7-linux-androideabi`, `i686-linux-android`, `x86_64-linux-android` for other ABIs)

```bash
export JAVA_HOME=/path/to/jdk-17
export ANDROID_HOME=/path/to/android-sdk
export NDK_HOME="$ANDROID_HOME/ndk/28.2.13676358"
source "$HOME/.cargo/env"

# The Android Studio project is already generated in src-tauri/gen/android.
# To regenerate it from scratch: npx tauri android init --ci

npm run android:build:debug     # debug APK, aarch64
npm run android:build:release   # release APK, aarch64 (signed if keystore.properties exists)
```

Release signing uses `src-tauri/gen/android/keystore.properties` (git-ignored):

```properties
storeFile=scripto-release.jks
storePassword=…
keyAlias=scripto
keyPassword=…
```

The included APK was signed with a locally generated key. For Google Play, create and guard your own upload key and keep it out of version control. The workflow reads the keystore and passwords from repository secrets: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`, `ANDROID_STORE_PASSWORD`.

Android-specific wiring:

- `src-tauri/gen/android/app/src/main/java/com/scripto/studio/MainActivity.kt` applies status bar, navigation bar, cutout and keyboard insets to the WebView so the interface never draws under system UI.
- The release APK in `release/` contains `arm64-v8a` only; add `--target` values to build for more ABIs.
- PDF, Fountain and backup exports use the Android Storage Access Framework (via `tauri-plugin-dialog`) and are written through the content resolver (`tauri-plugin-fs`).

### Tests and QA

```bash
npm test
cd src-tauri && cargo test --lib

# Browser QA scripts need Playwright's Chromium control on macOS and a preview server:
npm run preview -- --port 4173 --strictPort &
npm run qa:ui       # screenshots + new-script, typing, autosave, import, preview flows
npm run qa:flows    # empty state, delete/restore, import, undo/redo, outline, exports, 960px + 360px layouts
```

The QA scripts live in `scripts/` and write screenshots to `/tmp/scripto-qa`. Set `CHROME_PATH` or `SCRIPTO_URL` to point at a different browser or server.

PDF command-line helper (same code as the app):

```bash
cd src-tauri
cargo run --example export_pdf -- /path/project.json /tmp/out.pdf
```

---

## Keyboard shortcuts

| Action | Mac | Windows / Linux |
| --- | --- | --- |
| Next element / split block | `Enter` | `Enter` |
| Line break inside a block | `Shift+Enter` | `Shift+Enter` |
| Cycle block format forward / back | `Tab` / `Shift+Tab` | `Tab` / `Shift+Tab` |
| Remove empty block or merge upward | `Backspace` at line start | `Backspace` at line start |
| Undo / Redo | `⌘Z` / `⌘⇧Z` | `Ctrl+Z` / `Ctrl+Shift+Z` (or `Ctrl+Y`) |
| New script | `⌘N` | `Ctrl+N` |
| Preview & export | `⌘⇧E` | `Ctrl+Shift+E` |
| Exit focus mode / close dialog | `Esc` | `Esc` |
| Quit (saves first) | `⌘Q` | `Ctrl+Q` |

Copy, paste, cut and select-all use the normal system shortcuts.

---

## How the PDF is made

The PDF pipeline is deliberately small and deterministic:

1. Blocks are wrapped to element-specific character widths: 60 characters for action/headings, 35 for dialogue, 25 for parentheticals, 23 for character cues, 30 for right-aligned transitions. Scene headings, cues, transitions and shots are uppercased; parentheticals are italic.
2. Each page holds 54 twelve-point lines. Blank lines are inserted between elements (not between a cue and its speech). Scene headings keep at least two lines of the following block with them; two-line paragraphs avoid single-line widows; dialogue that crosses a page is repeated with `(CONT'D)`.
3. `src/lib/pagination.ts` lays out the preview; `src-tauri/src/pdf.rs` is a line-for-line Rust port. The preview page is rendered at 1 px = 1 pt and scaled, so what you see is the PDF.
4. `printpdf` writes the PDF with built-in Courier / Courier-Bold / Courier-Oblique so it does not depend on installed fonts. Common typographic punctuation is normalised to PDF-safe characters; characters outside Windows-1252 become `?` in preview/PDF. The editor itself stores full Unicode.
5. The title page is unnumbered; script pages start at `1.` top-right.

PDF files were checked with PyMuPDF for page size, page count, text content and coordinates during development. The **macOS app** was verified end-to-end by saving a six-page PDF through the real native dialog. The **Android release APK** was verified end-to-end on an Android 16 (API 36) arm64 emulator: launch, editing with the on-screen keyboard, force-stop and reopen (edits persisted), and **Save as PDF to Downloads** through the Android Storage Access Framework.

---

## Where your work lives

Tauri's per-user app data folder, under `projects/<project-id>.json` (one plain JSON file per script) plus `library.json`:

- **macOS:** `~/Library/Application Support/com.scripto.studio/`
- **Windows:** `%APPDATA%\com.scripto.studio\`
- **Linux:** `~/.local/share/com.scripto.studio/`
- **Android:** the app's private data directory (use **Save project backup** in Preview for a portable copy)

Use **Preview & export → Save project backup** to move a script between devices. Import it from **Import a script** in the library.

---

## Project layout

```
Scripto/
├── src/                         React + TypeScript front end
│   ├── views/                   Library, Editor, Write, Outline, Breakdown
│   ├── components/              Block editor, modals, PaperPage, Brand, Confirm
│   ├── lib/                     pagination, Fountain, screenplay, backend, tests
│   ├── data/                    sample project + templates
│   └── styles/                  tokens, base, library, editor, views, dialogs, responsive
├── src-tauri/
│   ├── src/lib.rs               Tauri commands, save-first quit, macOS menu
│   ├── src/storage.rs           Atomic per-project JSON storage
│   ├── src/pdf.rs               Rust pagination + PDF renderer + tests
│   ├── examples/export_pdf.rs   CLI QA exporter
│   ├── capabilities/            core + dialog permissions
│   └── gen/android/             Android Studio project (MainActivity insets, icons)
├── scripts/                     icon generator, DMG builder, browser QA scripts
├── docs/screenshots/            README images
├── .github/workflows/build.yml  Desktop matrix + Android job
└── release/                     Built app, DMG and APK (git-ignored)
```

Commands exposed to the front end: `load_projects`, `mark_initialized`, `save_project`, `delete_project`, `export_pdf`, `write_text_file`, `read_text_file`, `quit_app`.

---

## Scope and honest notes

- Scripto is an original app inspired by the focused, distraction-free feel of classic screenwriting tools. It is **not affiliated with Celtx**, and it does not try to reproduce Celtx's cloud production suite.
- There is **no cloud sync, account system, real-time collaboration, revision-colour workflow, storyboard tool or production breakdown export**. Everything is local to the device.
- iOS is not built (macOS, Windows, Linux and Android are the targets).
- Fountain export covers the core screenplay elements. Shot and General blocks become forced action lines and are best preserved through the `.scripto` backup; dual dialogue is not implemented.
- PDF/preview text is drawn in Courier (Windows-1252). Accented Latin characters work; non-Latin scripts are shown as `?` in preview/PDF while remaining intact in the editor and backups.
- Windows and Linux installers are configured but were not compiled on this Mac; use the workflow or build on those systems. The Android APK was built, signed and smoke-tested on an Android 16 arm64 emulator (not on physical hardware).
- Autosave is 450 ms; explicit flushes cover Back, close, quit, and backgrounding. A hard crash within that window could lose the last keystroke.

---

## Credits

- Built with [Tauri 2](https://tauri.app), [React](https://react.dev), [Vite](https://vite.dev), [printpdf](https://github.com/fschutt/printpdf) and [lucide](https://lucide.dev) icons.
- Bundled fonts via Fontsource: **Fraunces** (display), **DM Sans** (interface) and **Courier Prime** (screenplay) — all SIL Open Font License.
- App icon drawn by `scripts/make_icon.py` (a cream page with a coral fold).
- Sample script **The Last Ferry** is original filler content written for this project.
