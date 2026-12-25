# Scripto

**A lightweight screenwriting studio for macOS, Windows, Linux, Android and the web — with on-device voice dictation (Kroko or Whisper), optional AI context from DeepSeek, an AI shot list with layered concept visuals and stand-in models, a producer sheet, stripboard and call sheets, private cloud autosave and automatic updates.**

Scripto keeps the formatting out of your way so you can stay with the story. It is built with **Rust + Tauri 2** and a small **React + TypeScript** interface. There is no account and no telemetry. Your scripts live as plain JSON files on your device, and with a sync key of your choosing they also autosave to your own private Cloudflare workspace so you can pick up on any browser or in the app.

**Web app:** [scripto-app.pages.dev](https://scripto-app.pages.dev)
**Repository:** [github.com/kevinwithay/scripto](https://github.com/kevinwithay/scripto)

![Scripto voice dictation in the desktop app](docs/screenshots/voice-desktop.png)

| Write | Outline |
| --- | --- |
| ![Editor](docs/screenshots/editor-light.png) | ![Outline](docs/screenshots/outline-light.png) |
| **Breakdown** | **Preview & export** |
| ![Breakdown](docs/screenshots/breakdown-light.png) | ![Preview & PDF export](docs/screenshots/preview-light.png) |
| **Voice dictation on Android** | **Settings: Whisper engines & AI** |
| ![Voice dictation on Android](docs/screenshots/voice-mobile.png) | ![Settings](docs/screenshots/settings-voice.png) |
| **Try AI formatting with text first** | **Library** |
| ![Try AI with text](docs/screenshots/ai-preview.png) | ![Library](docs/screenshots/library-light.png) |
| **Night desk** | **On a phone** |
| ![Dark editor](docs/screenshots/editor-dark.png) | ![Mobile editor](docs/screenshots/editor-mobile.png) |

---

## What's new in 0.6

- **Shot list maker.** A new **Shots** tab builds a practical shot list from the script — scene by scene, with shot type, angle, movement, lens, equipment, cast, description, notes, a concept prompt and filmed ticks. Edit, add, duplicate, reorder or delete shots by hand; everything autosaves and syncs.
- **Concept visuals, flat or layered.** Generate a reference frame with your AI image key, or **Generate layered** to get an empty background plate plus separate movable cutouts for people and key objects. Drag layers with the mouse or a finger, resize them from the corner, nudge with arrow keys, reorder, hide or remove them, and reset the layout. Any flat visual becomes the background plate when you add a model.
- **Stand-in model library.** Drop ready-made vector silhouettes into any shot at any time — people standing, walking, seated, a child, chair, table, car, door, tree and crate — in ten colours. Recolour them, move them and resize them; they work offline and use no AI calls.
- **Producer sheet.** A new **Produce** tab extracts everything the shoot needs from the script: cast, locations, props, wardrobe, makeup and hair, vehicles, animals, extras, stunts and safety, VFX, and sound and playback. Edit items and notes, mark them ready, add your own, and filter by category. Without an AI key it still builds cast and locations.
- **Stripboard and shooting days.** Scenes grouped by location, day before night inside each set, split into rough shooting days by page count. Rename days, set dates and call times, move or reorder strips, unschedule scenes, add or remove days, or rebuild the schedule.
- **Call sheets and timelines.** A live call sheet for each shooting day with production contacts, locations, an automatic timeline (crew call, scene blocks with estimates, lunch, wrap), cast call times, scenes, day-specific props/wardrobe/notes and general notes. Copy it, export Markdown, or **Print / Save PDF** with a dedicated print stylesheet.
- **Everything travels together.** Shots, layers, stand-in models, producer items, shooting days and call sheet details live in the project JSON, sync through the private cloud workspace, survive `.scripto` backups, and remap scene references when a script is duplicated.

---

## What's new in 0.4

- **Scripto on the web.** The same editor, outline, breakdown, preview and export now run at **scripto-app.pages.dev** on Cloudflare Pages. No install needed.
- **Cloud autosave with a private sync key.** Open **Settings → Cloud sync**, choose a key of at least 8 characters, and every edit autosaves to your own Cloudflare D1 workspace about half a second after you pause. Enter the same key on another browser or in the installed app and both open the same library. The key itself is never sent to the server — the workspace id is its SHA-256.
- **Works offline.** If the connection drops, edits stay on the device and a queue pushes them the moment the connection returns. Deletes travel as tombstones, and newer edits beat older ones across devices.
- **No account, no passwords.** One private key per writer. Your DeepSeek API key, voice models and theme stay on each device.

---

## What's new in 0.3

- **Voice dictation.** Press **Dictate** (or `⌘⇧M` / `Ctrl+Shift+M`), speak naturally, pause, and watch properly formatted screenplay blocks land on the page. Speech recognition runs entirely on your device.
- **Whisper engines for fewer misheard words.** **Settings → Voice dictation** now offers three on-device engines: **Kroko Zipformer** (fast, streaming, ~71 MB), **Whisper Base English** (~161 MB) and **Whisper Small English** (~376 MB). Download one and it becomes the active engine; switch back any time with **Use**.
- **Context-aware formatting.** Scripto decides whether what you said is action, dialogue, a character cue, a parenthetical, a scene heading, a transition or a shot — from how you phrase it and what is already on the page. The local formatter works offline; plug in your **OpenCode Go DeepSeek** API key to let AI read the scene context for the trickier lines.
- **Scenes from natural descriptions (0.3).** *"There's a married couple sitting in the living room."* now opens `INT. LIVING ROOM - DAY` and keeps the sentence as action when your script isn't already in that room. *"We see a man walking down the street"* opens `EXT. STREET - DAY`; *"Cut to the kitchen"* becomes `INT. KITCHEN - DAY`. Freeform storytelling like *"one of the characters called Sam says to the other, wait up"* becomes a character cue and dialogue locally, and the formatter knows which scene you're already in so it doesn't repeat headings.
- **Try the AI with text first.** In **Settings → AI context**, type what you would say and press **Format with AI** to preview the blocks before you dictate. **On-device result** shows the offline rules side by side for comparison.
- **Automatic updates.** Scripto checks GitHub Releases quietly, downloads and installs a new version in the background, and shows a **Restart & update** card when it is ready.
- **Settings** for voice, AI and updates, from the library sidebar, the mobile settings icon, or the editor's `⋯` menu.

---

## Cloud sync and the web app

Scripto's web app lives at **https://scripto-app.pages.dev** (Cloudflare Pages, Pages Functions and D1).

### Turning it on

1. On the web app or in the installed app, open **Settings → Cloud sync**.
2. Type a sync key (at least 8 characters) and press **Connect cloud sync**.
3. On every other device, enter the same key in **Settings → Cloud sync**. The first connection merges what is already on that device with the cloud workspace.

### How it behaves

- **Autosave.** Same 450 ms debounce as before. In the browser the save writes the local cache and the cloud API; in the app it writes the local JSON file first and pushes to the cloud in the background. The "Saved" badge means safe on this device; queued changes retry every 15 seconds and whenever the browser comes back online.
- **Conflicts.** Last write wins by `updatedAt`, and the version that loses is kept in the library as *“Title (conflicted copy)”* whenever the winner had not seen it. Before saving over a script after more than 90 seconds without contact, Scripto checks the cloud first. Two devices typing in the same script within that window still resolve to the last write.
- **Staying current.** The local library opens immediately and syncs behind it. Returning to Scripto picks up changes from other devices.
- **Large libraries.** Only scripts the cloud lacks are uploaded, in parts below the API's 2.5 MB request limit.
- **Deletes.** Stored as tombstones (`deleted = 1` with the delete time). A script edited after the delete wins over the tombstone.
- **Offline.** Everything keeps working. Edits queue in `localStorage` (`scripto.cloud.queue`) and flush when the network returns or on the next launch.
- **What is not synced.** The DeepSeek API key and AI settings, speech models, theme and the sync key itself stay on each device. Voice dictation and AI formatting run in the installed app; the web version covers writing, editing, outline, breakdown, preview/print and Fountain/backup import-export.
- **Storage.** Sync key → `localStorage['scripto.cloud.key']` (site origin in the browser, app webview in the app). Workspace = SHA-256 of the key. D1 tables: `projects (workspace, id, data, updated_at, updated_ms, deleted)` and `meta (workspace, initialized, updated_at)`.

### API (Pages Functions, `functions/api/[[path]].js`)

All calls send `Authorization: Bearer <sync key>`.

| Method & path | Purpose |
| --- | --- |
| `GET /api/library` | `{ initialized, projects[], deleted[] }` for the workspace |
| `POST /api/sync` | Bulk LWW merge (`projects`, `deletions`, `initialized`), returns the snapshot |
| `POST /api/projects` | Upsert one project; returns the winning copy or tombstone |
| `POST /api/projects/:id/delete` | Tombstone one project (`{ deletedAt }`) |
| `POST /api/initialized` | Mark the workspace seeded |

### Deploying

```bash
npm run build
npx wrangler d1 execute scripto-cloud --remote --file=schema.sql   # first time only
npx wrangler pages deploy                                            # reads wrangler.toml
```

Cloud QA against the deployed app (two browser contexts acting as two devices):

```bash
npm run qa:cloud
```

---

## Voice dictation

### How it works

1. Open **Settings → Voice dictation** (sidebar, mobile gear icon, or `⋯` menu) and download the speech engine you want. Kroko is the smallest; Whisper Base or Whisper Small trade a larger one-time download for better accuracy with names and messy speech. Kroko may already be installed from an earlier version.
2. Open a script, put the caret where you want to start (or just start at the end), and press **Dictate** in the top bar.
3. Speak. A dark voice dock appears above the status bar with live levels, your current partial words (with Kroko's streaming engine), and a chip showing whether formatting is **On-device** or using **DeepSeek context**.
4. Pause for about a second. The phrase is recognized, classified, inserted as screenplay blocks, and the newest block scrolls into view.
5. Press **Done** to flush the last words, or **Discard** to drop the unfinished line. `⌘M`/`Ctrl+Shift+M`, or clicking the red **Done** button in the top bar, finishes too. Switching to Outline or Breakdown also finishes cleanly.

Audio is captured with `cpal` and transcribed on-device through `sherpa-onnx`. Audio never leaves your device. The frontend receives partial transcripts, levels, finalized lines and state changes as Tauri events and formats them into blocks in the editor, where normal undo (`⌘Z`) steps back through each spoken insertion.

### Speech engines

| Engine | Download | How it behaves |
| --- | --- | --- |
| **Kroko Zipformer** (default, recommended on phones) | ~71 MB | Streaming *Kroko ASR Community English*. Shows partial words while you speak and commits a line after a short pause. |
| **Whisper Base English** | ~161 MB | OpenAI Whisper Base (int8 ONNX via sherpa-onnx). Decodes each phrase after you pause; usually better with names, punctuation and messy speech. |
| **Whisper Small English** | ~376 MB | OpenAI Whisper Small (int8 ONNX). The most accurate of the three, with slightly more wait per phrase and a bigger download. |

- Pick the engine (or download it) in **Settings → Voice dictation**. A freshly downloaded engine becomes active automatically; an installed engine can be switched with **Use**. While a download is running the other download buttons are disabled. Switching engines is disabled during a live dictation.
- Whisper is non-streaming: while you speak you see the level bars, not partial words. **Silero VAD** (a small 630 KB on-device voice-activity model downloaded alongside Whisper) segments speech; a pause of about 0.7 s closes a phrase, and a 24 s maximum caps long monologues. Each phrase is decoded on a worker thread, so you can keep talking while the previous one is being recognized. **Done** flushes and decodes the in-progress phrase.
- Whisper output is punctuated with commas and quotes; the local formatter handles that style too (e.g. `Interior coffee shop, night, rain drums on the awning, Mara says softly, "You came."`).
- The chosen engine is stored in `active-engine.txt` under the app's `models/` folder. Kroko is the default until another engine is downloaded (or your saved choice is missing/uninstalled).

### Things you can say

| You say | What lands on the page |
| --- | --- |
| "Interior coffee shop night." | `INT. COFFEE SHOP - NIGHT` — scene heading |
| "Exterior rooftop, dawn." | `EXT. ROOFTOP - DAWN` — scene heading |
| "Interior coffee shop night, rain drums on the awning." | Scene heading, then Action `Rain drums on the awning.` |
| "Cut to." / "Fade to black." / "Smash cut to." | `CUT TO:` / `FADE TO BLACK.` / `SMASH CUT TO:` — transition |
| "Rain drums on the awning." | Action |
| "Mara says, you came." | Character `MARA`, Dialogue `You came.` |
| "Mara says softly, you came, and Daniel says, I said I would." | Two character cues, a `(softly)` parenthetical and two dialogue blocks in order |
| "Mara." *(pause)* "You came." | Character `MARA`, then Dialogue `You came.` — an open cue takes the next line as speech |
| "Character, Mara." then "Parenthetical, softly." then "You came." | Cue → `(SOFTLY)` parenthetical → Dialogue, with the cue still waiting for speech |
| "Close on her face." | `CLOSE ON HER FACE.` — shot |
| "Mara: You came." | Character `MARA`, Dialogue `You came.` |
| "Scene heading, exterior ferry deck, night." | `EXT. FERRY DECK - NIGHT` — explicit command |
| "Action, wind pulls at the laundry lines." | Action |
| "Dialogue, I said I would." | Dialogue |
| "Shot, over the shoulder on Daniel." | Shot `OVER THE SHOULDER ON DANIEL.` |
| "Rain falls, new paragraph, wind shakes the windows." | Two Action blocks |
| "Are you coming question mark" | `Are you coming?` |
| "Mara says she is coming tomorrow." | Action — reported speech, not dialogue |
| "We open on an exterior shot of a school at night. Two kids are running across the yard, and one of them called Sam says to the other, wait up." | Scene heading `EXT. SCHOOL - NIGHT`, Action, Character `SAM`, Dialogue `Wait up.` |
| "On an interior shot of a kitchen. Mara is washing dishes." | Scene heading `INT. KITCHEN - DAY`, Action |
| "Daniel says to Maya, I said I would." | Character `DANIEL`, Dialogue `I said I would.` |
| "There's a married couple sitting in the living room." | Scene heading `INT. LIVING ROOM - DAY`, Action — when the script isn't already in that room |
| "A married couple is sitting in the living room at night." | Scene heading `INT. LIVING ROOM - NIGHT`, Action |
| "We see a man walking down the street." | Scene heading `EXT. STREET - DAY`, Action |
| "Inside a coffee shop, a barista wipes the counter." | Scene heading `INT. COFFEE SHOP - DAY`, Action |
| "Cut to the kitchen." | Scene heading `INT. KITCHEN - DAY` (heading only) |
| "Living room, night." / "On the bus, morning." | Scene heading `INT. LIVING ROOM - NIGHT` / `INT. BUS - MORNING` |

More behaviour:

- A bare character name (`Mara`, `Daniel Tan`, `Captain Daniel`) is treated as a cue only when it looks like a name; one-word sentences such as *Silence.*, *Rain.* or *The End.* stay action. Use **Character, Name** when in doubt.
- Reported speech like *Mara says she is coming* stays action. *Mara says you came* is read as direct speech.
- Parenthetical adverbs and whisper/shout/mutter verbs become parentheticals automatically.
- Headings with a missing place or time use placeholders (`INT. LOCATION - DAY`) that you can edit normally.
- Voice insertion replaces an empty placeholder block instead of leaving a blank line before it. If you click another block while dictating, the next inserted line anchors there instead.
- **Place inference.** A descriptive line that names a place (`in the living room`, `on the street`, `at the coffee shop`, `outside the house`, `in the car`, `in the park`, `on the rooftop`, `at home`, …) opens a scene heading before the action when the script isn't already in that location. Interior vs exterior is inferred from the preposition and the place (`in/inside` → `INT.`, `outside/on the street` → `EXT.`); time of day comes from words like night, morning, sunset or dawn, defaulting to DAY. If the nearest scene heading at the caret already matches (same INT/EXT and place), no duplicate heading is added — the line stays action. While a character cue is waiting for dialogue, a line that mentions a room stays dialogue.
- Recognition commits on short pauses. With Kroko, Scripto holds those chunks for about 950 ms so a sentence split across two pauses still reaches the formatter as one complete thought (**Done** flushes immediately). With Whisper each completed phrase is already whole, so finals land after ~150 ms.
- Spoken questions (*"What's the day like today"*) get a question mark even when the recognizer writes a full stop.
- Dictation is currently **English** (all three engines are English models). The parser and engine path are separate, so more languages can be added later.

### Optional AI context (OpenCode Go · DeepSeek)

The built-in formatter is deterministic, offline and unit tested. For natural phrasing that rules alone handle poorly, you can let a small, cheap LLM read the scene context before placing each finalized line.

1. Open **Settings → AI context**.
2. Paste your **OpenCode Go API key**. Defaults are already filled in:
   - Endpoint: `https://opencode.ai/inference/go/openai/v1`
   - Model: `deepseek-v4.1-flash` (DeepSeek V4.1 Flash 1214)
3. Press **Test connection** to check the key and model, then **Save**.
4. Before you dictate, try it in **Try it with text first** (same panel): type what you would say or paste a transcript, then press **Format with AI** to see the exact blocks the AI would place. Press **On-device result** to compare with the offline rules. The preview uses the key and endpoint currently in the form, even before saving, and sends only the text you typed.

What happens when it is on:

- Each finalized **line of text** (never audio), along with whether a character cue is waiting and the last few blocks, is sent to `POST {endpoint}/chat/completions` with your key and the required `x-opencode-session` header.
- The model is told to reorganise freeform storytelling into screenplay grammar — scene descriptions become scene headings and action, and "X says to Y, …" becomes a character cue for X, a parenthetical if needed, and dialogue — while staying faithful to the writer's words.
- The model returns strict JSON blocks plus `pendingCue`; Scripto validates and normalises them before inserting.
- If the endpoint is unreachable, the key is wrong, the quota is hit, or the model returns something unusable, Scripto silently falls back to the on-device formatter for 15–30 seconds (the dock chip says **Local fallback**) and never blocks your dictation. No toast spam.
- Low reasoning effort is requested to keep calls fast and cheap; a gateway that rejects that parameter gets one automatic retry without it.
- The key is stored only in Scripto's local `settings.json` with owner-only permissions, never in project files. Your system keychain is not used.
- Turning the toggle off removes the AI entirely. Android works the same way as desktop for AI; only the speech model is on-device in both cases.

Prices and model availability belong to OpenCode Go; see their console for current rates. The defaults match `https://opencode.ai/inference/go/openai/v1` and the model ID `deepseek-v4.1-flash`.

---

## Shot list and concept visuals

The **Shots** tab turns the script into a practical shot list and sketches a reference frame for each setup.

- **Generate from the script.** In the installed app, **Generate from script** sends the script to the configured chat model in scene-aligned parts and builds a new shot list. Each shot carries its scene, shot type, camera angle, movement, lens, equipment, cast, description, production notes and a text-to-image concept prompt. Long scripts are split by scene so every request stays small, and the progress bar shows which part is being planned. Generation uses the API key from **Settings → AI context**; the dictation toggle only affects spoken-line formatting. If shots already exist, Scripto asks before replacing them, and a failed run leaves the current list untouched.
- **Edit and add by hand.** Select any shot to change its scene, description, shot type, angle, movement, lens, equipment, cast or notes. Add a shot from the header or from a scene's **+** button, duplicate it, reorder it inside its scene, delete it, or tick **Mark filmed** as you cover the list. Every change autosaves and syncs with the project, and shots are grouped under the scene headings from Write.
- **Concept prompts.** Every shot has an editable **Concept prompt**. **Rebuild from details** drafts one from the shot's own details, and **Copy prompt** puts it on the clipboard for any other AI image tool. Press **Generate visual** to send the prompt to the image model saved in Settings. The image is scaled to a 520 px JPEG data URL capped at 48,000 characters and stored in the project, so it syncs, travels in backups and appears in both the shot list and the detail panel. Regenerating or removing a visual only changes that shot.
- **Layered visuals.** **Generate layered** first asks the chat model to plan an empty background plate and up to four movable subjects (people and key objects) with placement, then generates each layer as its own image call and cuts the subjects out. The background is stored as a compact JPEG; each cutout is trimmed, made transparent and stored as WebP (PNG fallback). The old flat visual becomes the background plate when you add a model by hand. If the layer planner is unavailable, Scripto falls back to a local plan built from the shot's cast.
- **Move people and things around.** A layered concept visual is an interactive stage: drag a layer with the mouse or a finger, drag its corner dot to resize, use arrow keys to nudge the selected layer, or use the layer chips and controls to bring a layer forward or send it backward, hide/show it, recolour a stand-in model, delete it, or **Reset layout**. **Add model** opens a library of stock stand-in silhouettes — people standing, walking, seated, a child, chair, table, car, door, tree and crate — in ten colours. Models are tiny SVG layers, work without an AI key or internet connection, and can be dropped into any shot at any time, even when no generated visual exists yet. The shot list thumbnail shows the composed layers live.
- **Image settings.** **Settings → AI context → Shot lists & concept visuals** sets the **Image endpoint** (default `https://opencode.ai/inference/openai/v1`), **Image model** (default `gpt-image-2.5-sunburst`) and **Frame size** (landscape 1536 × 1024, square 1024 × 1024 or portrait 1024 × 1536). It reuses the API key above. Scripto sends an OpenAI-compatible `POST {endpoint}/images/generations` with `model`, `prompt`, `size`, `n: 1` and `quality: "medium"` (retried once without unsupported optional fields when a gateway rejects them). Layer cutouts ask for a square `1024x1024` transparent PNG (`background: "transparent"`, `output_format: "png"`), and if an endpoint returns a plain solid backdrop instead, Scripto removes that backdrop in the browser before trimming the cutout.
- **Cost.** OpenCode image models bill to your OpenCode balance and are not included in a Go subscription. A flat visual uses one image call; a layered visual uses one chat planning call plus one image call for the background and one per movable layer (so up to five image calls for a four-layer shot). Stand-in models are free and local. Nothing is generated until you press a generate button, and a failed layer generation keeps the previous visual.
- **Web app.** In the browser you can add, edit, reorder, duplicate and delete shots, place and recolour stand-in models, drag and resize layers, rebuild or copy concept prompts, and export layered shots inside project backups. Generating a shot list, flat visual or layered visual runs only in the installed app.

---

## Producer sheet, stripboard and call sheets

The **Produce** tab turns the script into the paperwork a shoot runs on. Every document is editable, saved with the project, and exports as Markdown.

- **Producer sheet.** **Generate from script** reads the whole script in scene-aligned parts and lists everything the shoot needs — **cast, locations, props, wardrobe, makeup and hair, vehicles, animals, extras, stunts and safety, VFX, and sound and playback** — with scene references and short notes. Cast and locations are also built from the script directly, so a speaking role or a location is never missed. Each category can be filtered, ticked as ready, edited inline (name, notes), deleted, or added to by hand with the **Add item** bar. Without an AI key (or in the browser) **Build from script** still produces the cast and locations sheet for you to edit.
- **Stripboard and shooting schedule.** Scripto groups scenes by location (set) so each place is shot once, orders day scenes before night scenes inside a set, and splits them into rough shooting days by page budget (about three pages or eight strips a day). Every day can be renamed, given a date, call time and notes; every strip shows scene number, heading, INT/EXT, time, cast, synopsis, page and rough shooting-time estimates, and can be moved to another day, unscheduled, or reordered with up/down buttons. **Add day** starts an empty day, and **Rebuild** regroups the script into fresh days. Scenes without a day appear under **Unscheduled scenes** so they can be placed with one click.
- **Call sheets.** Pick any shooting day to see a live call sheet preview built from the project title, day label, date and crew call. Fill in production company, director, producer, 1st AD, location contact, nearest hospital, weather, general notes and day notes — fields you leave blank print as “—”. The sheet lists the day's locations, an automatic timeline (crew call and safety briefing, scenes with estimated start/end times and durations, a 30-minute lunch break once four hours have passed since call, and camera wrap), the scenes table, cast call times (each speaking character's call is 30 minutes before their first scene, never before crew call), the producer items needed on that day, and notes. **Copy** copies the Markdown, **Export .md** saves a file (native dialog in the app, download in the browser), and **Print / Save PDF** opens the system print dialog with a dedicated print stylesheet that prints only the call sheet paper.
- **AI extraction.** Producer-sheet generation needs the same API key as AI context and runs only in the installed app. It sends each scene-aligned script excerpt to the configured chat model and merges duplicates across excerpts (one item per category and name, with scene references unioned). Timings and schedules are deterministic estimates, not AI guesses.
- **Storage and sync.** Producer items, shooting days, call sheet details, layered visuals and stand-in models live inside the project JSON, so they save, sync and travel in `.scripto` backups with the script. Duplicating a script remaps all scene references in its shots, producer items and shooting days.

---

## Automatic updates

On **desktop** (macOS, Windows, Linux), Scripto uses Tauri's updater with its own signing key and a GitHub Releases manifest:

- **Endpoint:** `https://github.com/kevinwithay/scripto/releases/latest/download/latest.json`
- **Background checks:** ~2.6 seconds after launch, then every six hours while the app is open, when **Install updates automatically** is enabled (default).
- **Download & install:** happens automatically in the background. The app keeps working.
- **Restart:** when the update is installed, a card in the bottom-right shows *“Scripto vX is ready”* with **Restart & update**. Clicking it flushes unsaved edits and relaunches. Quitting normally and reopening also loads the new version.
- **Signing:** every updater artifact is signed with the project's minisign key. The public key is embedded in `tauri.conf.json`; the updater refuses anything whose signature does not match.
- **Manual check:** **Settings → Updates → Check now** (and the status line there) always works, even when automatic checks are off.
- **Verified end to end:** the v0.2.0 macOS app was launched, detected v0.2.1 on its own, installed it in the background, showed the *“Scripto v0.2.1 is ready”* card, and after **Restart & update** relaunched as v0.2.1. The same flow was repeated from v0.2.1 → v0.3.0.

**Android update path:** Tauri's official updater does not support Android, so the Android app does not self-install. It tells you to download the new APK from [GitHub Releases](https://github.com/kevinwithay/scripto/releases/latest) (Settings → Updates → Check now explains this too). Install it over the existing app; your projects stay in place.

### Cutting a release (maintainers)

1. Bump the version in `package.json`, `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json`; commit.
2. Build with the updater signing key loaded:
   ```bash
   export TAURI_SIGNING_PRIVATE_KEY="…"           # private key content or path
   export TAURI_SIGNING_PRIVATE_KEY_PASSWORD="…"
   npx tauri build --bundles app                   # macOS; full `npx tauri build` on Linux/Windows
   npm run make:dmg
   ```
   Tauri writes `Scripto.app.tar.gz` and `.sig` under `src-tauri/target/release/bundle/macos/`.
3. Write `latest.json` and attach it, the `.tar.gz`, the `.sig`, the DMG and the Android APK to the GitHub Release tagged `vX.Y.Z`:
   ```json
   {
     "version": "0.3.0",
     "notes": "What changed in this release.",
     "pub_date": "2026-12-20T12:00:00Z",
     "platforms": {
       "darwin-aarch64": {
         "signature": "<contents of Scripto.app.tar.gz.sig>",
         "url": "https://github.com/kevinwithay/scripto/releases/download/v0.3.0/Scripto.app.tar.gz"
       }
     }
   }
   ```
   Add `windows-x86_64`, `linux-x86_64` entries from those builds as they become available.
4. Mark the release as **latest** (normal `gh release create` does this). Existing installs pick it up on their next check.

The private signing key is never committed. On the maintainer's Mac the local key and CI secrets are stored outside the repository (`~/.config/scripto-updater/` and GitHub Actions secrets `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`). Losing the key or password means existing installs cannot verify future updates.

`.github/workflows/build.yml` builds macOS, Ubuntu and Windows desktop bundles (with updater artifacts when the signing secrets are present) and an Android release APK, uploading them as workflow artifacts. It does not publish a GitHub Release automatically.

---

## Everything else Scripto does

### Write

- Automatic formatting for eight elements: **Scene heading, Action, Character, Dialogue, Parenthetical, Transition, Shot** and **General text**.
- Industry-style page setup: US Letter, Courier 12 pt, 1.5″ left margin, 1″ right margin, 54 lines per page.
- **Enter** moves Scene heading → Action, Action → Action, Character → Dialogue → Character, Parenthetical → Dialogue, Transition → Scene heading. In the middle of a line it splits the block like a text editor.
- **Tab / Shift+Tab** cycles the current block through every format.
- Typing `INT.`, `EXT.`, `INT./EXT.` from an empty block creates a scene heading; `>` makes a transition; an ALL-CAPS name + Enter in Action becomes a Character cue with a fresh Dialogue block.
- Character cues and scene headings suggest names, locations and times already used in the script as you type. **Tab** accepts, **Esc** hides them; **Enter** keeps exactly what you typed.
- **Find and replace** (⌘F / Ctrl+F) with whole-word and match-case options. Names written in capitals stay in capitals, and one undo reverses Replace all.
- Multi-line paste is parsed into screenplay blocks with the same context engine used for dictation.
- Scene navigator with parsed INT/EXT, location, time and synopsis; automatic scene numbers in the gutter; active element label; undo/redo; focus mode; live pages/scenes/words/runtime.
- Title page editor with live preview.

### Outline and Breakdown

- Every scene heading becomes an **index card** with parsed setting, page span, speaking count and an editable synopsis. **Open scene** jumps back to the heading in Write.
- Breakdown stats (pages, screen time, scenes, speaking roles, locations), dialogue-ranked cast and a scene table with setting, time, cast and pages. Character names are grouped so `HARBOUR` and `HARBOUR (V.O.)` count once.
- Everything updates as you type or dictate.

### Shot list

- The **Shots** tab mirrors the script's scene headings as groups of shots. Each shot holds an editable description, shot type, angle, movement, lens, equipment, cast, notes, a concept prompt, a flat or layered concept visual, and a tick for filmed.
- **Produce** holds the producer sheet, stripboard and call sheet described under [Producer sheet, stripboard and call sheets](#producer-sheet-stripboard-and-call-sheets).

### Save to PDF

- **Preview & export** renders the real paginated pages, scaled to fit; the preview and PDF share the same point-based layout engine (`src/lib/pagination.ts` and `src-tauri/src/pdf.rs` are kept in lockstep).
- Layout: US Letter 612 × 792 pt, built-in Courier 12 pt (bold headings/cues/transitions/shots, italic parentheticals), page numbers top-right, `(CONT'D)` when dialogue crosses a page, orphan/widow and stranded-heading protection, optional title page.
- Text outside Latin-1 (Chinese, Japanese, Korean, Cyrillic, Tamil, Hindi, Arabic, Thai, …) is matched to a font installed on the device, shaped, and embedded as a small subset (`src-tauri/src/pdf_fonts.rs`). Chinese and Japanese wrap between characters. If the device has no font for a character it prints as `?` and Scripto tells you which. Emoji are not supported. `src/lib/wrap-fixtures.json` tests both layout engines against the same line breaks.
- **Save as PDF**, **Export Fountain**, and **Save project backup** (`.scripto` JSON) use native dialogs. On Android those return `content://` URIs, which Scripto reads and writes through the Android content resolver.
- Verified with PyMuPDF (page size, count, text and coordinates) and end-to-end saves on macOS 0.1 and Android 0.1. Scripto 0.2's PDF code is unchanged.

### Library

- Continue-writing hero card with a miniature of the opening page; project cards in each script's cover colour.
- Search, sort, rename, duplicate, delete, restore sample, import Fountain / Scripto / JSON / TXT.
- Templates: Feature film, Short film, TV pilot, Stage play, Blank script, each with its own default credit line.
- Bundled sample short film **The Last Ferry** (9 scenes, 5 script pages), seeded on first launch.

### Everywhere

- **Daylight / Night desk** themes; follows the system by default and remembers your choice.
- Responsive: desktop scene rail and paper sheet; phones get the bottom tab bar, scrolling format chips, stacked settings and full-screen Preview. Android insets (status bar, navigation bar, cutout, keyboard) are applied natively in `MainActivity.kt`.
- Local-first storage in plain JSON; autosave every 450 ms; save-first quit (`⌘Q` / `Ctrl+Q`, window close, Dock → Quit) and flush on background. The `getUserMedia` audio grant is requested at runtime on Android and the native `cpal` stream opens immediately afterwards.

---

## Ready-built artifacts

In [`release/`](release/) on the maintainer's Mac (git-ignored):

| Platform | File | Notes |
| --- | --- | --- |
| macOS (Apple Silicon) | `release/Scripto.app` | ~28 MB app bundle (includes the on-device speech runtime). |
| macOS (Apple Silicon) | `release/Scripto_0.6.0_arm64.dmg` | Drag-to-Applications disk image. |

GitHub Releases on [kevinwithay/scripto](https://github.com/kevinwithay/scripto/releases) hold the current files (latest: **v0.6.0**) plus the updater `.tar.gz`, `.sig` and `latest.json`, and the web app is deployed at **https://scripto-app.pages.dev**. The tagged **voice-model-v1** release holds the four Kroko speech-model files, and the pre-release **voice-model-v2** holds the six Whisper Base / Small files plus the shared Silero VAD model that the app downloads on demand.

> macOS builds are ad-hoc signed and **not notarized** (no Apple Developer ID). They run locally; for general distribution sign with a Developer ID and notarize. The Android APK is signed with a local upload key — use your own key for Google Play. Windows and Linux installers are configured in the workflow but are not compiled on this Mac.

---

## Run and build from source

```bash
npm install
npm run app:dev        # Tauri dev window with hot reload
npm test               # Vitest: dictation rules, AI JSON parsing, layout, Fountain, breakdown
cd src-tauri && cargo test --lib   # Rust: PDF layout + rendering
```

Type-check + production web bundle: `npm run build`.

### Desktop builds

```bash
# macOS .app + updater artifacts, then a DMG without Finder automation
export TAURI_SIGNING_PRIVATE_KEY="…"
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD="…"
npm run app:build:app
npm run make:dmg

# Full Tauri bundle (all desktop OSes)
npm run app:build
```

Because `createUpdaterArtifacts` is enabled, desktop builds need `TAURI_SIGNING_PRIVATE_KEY` (and its password) set. Without a key, temporarily disable `bundle.createUpdaterArtifacts` for a local-only build.

- **Windows:** run `npm run app:build` on Windows with WebView2 and Microsoft C++ Build Tools.
- **Linux:** install WebKitGTK 4.1, `libasound2-dev` (for microphone capture via ALSA), `libxdo-dev`, `libssl-dev`, `librsvg2-dev`, `libayatana-appindicator3-dev` and build tools. Outputs `.deb`/`.rpm`/AppImage.
- The stock Tauri DMG step needs Finder automation permission; `npm run make:dmg` avoids it with `hdiutil` alone.

### Android

Requirements: JDK 17, Android SDK with `platforms;android-37.0`, `build-tools;37.0.0`, `platform-tools`, NDK `28.2.13676358`, Rust `aarch64-linux-android` target, and `ANDROID_HOME` / `NDK_HOME` / `JAVA_HOME` set.

```bash
npx tauri android init --ci      # only if regenerating gen/android
npm run android:build:release    # signed if keystore.properties exists; arm64
npm run android:build:debug      # debug-signed APK
```

Minimum Android version is **8.0 (API 26)** because the microphone backend uses AAudio. The manifest requests `RECORD_AUDIO` and `MODIFY_AUDIO_SETTINGS`; Wry's `getUserMedia` bridge triggers the runtime prompt before `cpal` opens the stream.

Signing: create a keystore and `src-tauri/gen/android/keystore.properties` (`storeFile`, `storePassword`, `keyAlias`, `keyPassword`); both are git-ignored. The workflow reads them from `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`, `ANDROID_STORE_PASSWORD`.

The speech models are **not** bundled in the APK or desktop app. At runtime Scripto downloads the chosen engine into its app-data `models/<engine>/` folder and verifies each SHA-256 before use.

**Kroko ASR Community English** — `https://github.com/kevinwithay/scripto/releases/download/voice-model-v1/`:

| File | Bytes | SHA-256 |
| --- | --- | --- |
| `encoder.onnx` | 70,092,599 | `d4881c57449d581e0770fd53fa66c2fdc6cd167d92ece7c715e603defc96d9d4` |
| `decoder.onnx` | 617,488 | `455ba38466fce8d5a57e7db68a323b684079ca4d9e1dd93a740d9b2429aae3b1` |
| `joiner.onnx` | 336,817 | `d406f616736350e2a7df3e39398b78eb2fc1a2ca6973a19d3853fa3227e25b52` |
| `tokens.txt` | 6,310 | `396dbeb5f4858875690716084f54e90d339679d0ba3e6b5b584f3d7589254d2d` |

**Whisper Base English (int8) + Silero VAD** — `https://github.com/kevinwithay/scripto/releases/download/voice-model-v2/`:

| File | Bytes | SHA-256 |
| --- | --- | --- |
| `whisper-base-en-encoder.int8.onnx` | 29,120,534 | `ef6b936f4c9b1d90a3b68634b60c4ed8576b26172b33c2535ec0e933c9edb823` |
| `whisper-base-en-decoder.int8.onnx` | 130,669,978 | `f7162ad6db2dbef16cfaeaa7f945b9d7dd9c1b8d472f6aca82f2273d185e4d41` |
| `whisper-base-en-tokens.txt` | 835,554 | `306cd27f03c1a714eca7108e03d66b7dc042abe8c258b44c199a7ed9838dd930` |
| `silero_vad.onnx` | 643,854 | `9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6` |

**Whisper Small English (int8) + Silero VAD** — `https://github.com/kevinwithay/scripto/releases/download/voice-model-v2/`:

| File | Bytes | SHA-256 |
| --- | --- | --- |
| `whisper-small-en-encoder.int8.onnx` | 112,442,483 | `8bdac288f369aa94ee2194059238c465ed82ea9d47ee8fa4a8c0a891873e462f` |
| `whisper-small-en-decoder.int8.onnx` | 262,223,042 | `710ccf890e10f3faa15f51ec346081a2723c9f3adb6e4da81c6573a5a6f877fb` |
| `whisper-small-en-tokens.txt` | 835,554 | `306cd27f03c1a714eca7108e03d66b7dc042abe8c258b44c199a7ed9838dd930` |
| `silero_vad.onnx` | 643,854 | `9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6` |

### Tests and QA

```bash
npm test

# Browser QA on macOS with Playwright controlling the installed Chrome (preview server on :4173):
npm run preview -- --port 4173 --strictPort &
npm run qa:ui
npm run qa:flows
npm run qa:writing   # caret movement, suggestions, Fountain synopsis import
```

`npm test` runs 158 Vitest tests across two-device cloud sync (against the real API code and schema), dictation rules (including freeform storytelling and scene inference), AI JSON parsing, shot lists, layered visuals, stand-in models, producer sheets, stripboards, call sheets, pagination and Fountain. `cargo test --lib` runs 25 Rust tests (PDF layout/rendering, script backups, Whisper text cleanup, and the shot-list, layer-plan, layer-image and producer-sheet HTTP paths against a local mock server). `npm run qa:sync` checks sync in two browsers without contacting the deployed site. `scripts/qa.mjs` and `scripts/qa-extra.mjs` cover the library, typing rules, title page, preview, outline, breakdown, search, duplicate/delete, import, undo/redo, exports and responsive layouts at 1440, 960, 390 and 360 px. Set `CHROME_PATH` / `SCRIPTO_URL` to override the browser or server.

---

## Keyboard shortcuts

| Action | Mac | Windows / Linux |
| --- | --- | --- |
| Start / finish voice dictation | `⌘⇧M` | `Ctrl+Shift+M` |
| Next element / split block | `Enter` | `Enter` |
| Move between blocks | `↑` `↓` `←` `→` | `↑` `↓` `←` `→` |
| Accept a suggested name or location | `Tab` (or `↓` then `Enter`) | `Tab` (or `↓` then `Enter`) |
| Line break inside a block | `Shift+Enter` | `Shift+Enter` |
| Cycle block format | `Tab` / `Shift+Tab` | `Tab` / `Shift+Tab` |
| Remove empty block or merge upward | `Backspace` at line start | `Backspace` at line start |
| Undo / Redo | `⌘Z` / `⌘⇧Z` | `Ctrl+Z` / `Ctrl+Shift+Z` (or `Ctrl+Y`) |
| New script | `⌘N` | `Ctrl+N` |
| Preview & export | `⌘⇧E` | `Ctrl+Shift+E` |
| Finish focus mode / close dialog | `Esc` | `Esc` |
| Quit (saves first) | `⌘Q` | `Ctrl+Q` |

---

## Project layout

```
Scripto/
├── src/                          React + TypeScript front end
│   ├── views/                    Library, Editor, Write, Outline, Breakdown, Shots, Produce
│   ├── components/               BlockEditor, ShotEditor, ShotLayerEditor, produce/ panels, VoiceDock, SettingsModal, UpdateBanner, modals…
│   ├── lib/                      dictation.ts, aiFormat.ts, shots.ts, layers.ts, standIns.ts, producer.ts, image.ts, cloud.ts, backend.ts, useUpdater.ts, pagination.ts, fountain.ts…
│   ├── data/                     sample project + templates
│   └── styles/                   tokens, base, library, editor, views, dialogs, voice, responsive
├── functions/api/[[path]].js     Cloudflare Pages Functions sync API (D1)
├── schema.sql                    D1 tables for cloud sync
├── wrangler.toml                 Pages project + D1 binding
├── src-tauri/
│   ├── src/lib.rs                Tauri commands, save-first quit, macOS menu
│   ├── src/voice.rs              cpal capture, Kroko streaming + Whisper engines, downloads
│   ├── src/ai.rs                 OpenCode Go DeepSeek formatting, shot list planning + concept visuals, connection test
│   ├── src/settings.rs           app settings (owner-only permissions) + per-install session id
│   ├── src/storage.rs            atomic per-project JSON storage
│   ├── src/pdf.rs                Rust pagination + PDF renderer + tests
│   ├── Info.plist                NSMicrophoneUsageDescription
│   ├── capabilities/             core, dialog, updater, process permissions
│   └── gen/android/              Android Studio project (insets, microphone permissions, signing)
├── scripts/                      icon generator, DMG builder, browser QA scripts (qa.mjs, qa-extra.mjs, qa-cloud.mjs)
├── docs/screenshots/             README images
├── .github/workflows/build.yml   desktop matrix + Android job
└── release/                      built app, DMG and APK (git-ignored)
```

Tauri commands: `load_projects`, `mark_initialized`, `save_project`, `delete_project`, `export_pdf`, `write_text_file`, `read_text_file`, `print_window`, `load_settings`, `save_settings`, `voice_status`, `start_voice`, `stop_voice`, `download_voice_model`, `set_voice_engine`, `ai_classify`, `ai_preview`, `ai_test`, `ai_shot_list`, `ai_image`, `ai_layer_image`, `ai_layer_plan`, `ai_producer_sheet`, `quit_app`.

Events emitted by Rust: `voice://state`, `voice://partial`, `voice://final`, `voice://level`, `voice://download`, and `scripto://flush-and-exit`.

---

## Scope and honest notes

- Scripto is an original app inspired by the focused, distraction-free feel of classic screenwriting tools. It is **not affiliated with Celtx**, and it does not try to reproduce Celtx's cloud production suite.
- No account system, real-time collaboration, revision colours or production breakdown exports. Shot lists stay inside Scripto and its project backups; there is no PDF or spreadsheet export for them yet.
- Cloud sync is opt-in through a private key you choose — there is no sign-up and no server-side password.
- The web version writes, edits, outlines, breaks down, previews/prints and imports/exports, edits shot lists and layered stand-in compositions, edits producer sheets, stripboards and call sheets, builds a basic cast-and-locations producer sheet, and exports/copies every document as Markdown. Voice dictation, AI shot-list generation, AI layered visuals, AI producer extraction and the native print dialog run only in the installed app; the browser uses its own print dialog for call sheets and concept prompts can be copied into another image tool.
- Concept visuals are compressed data URLs stored inside the project JSON: flat visuals and background plates are JPEGs capped at 520–640 px and 46,000–48,000 characters, cutout layers are trimmed WebP/PNG data URLs capped at 380 px and 38,000 characters, and stand-in models are tiny SVG data URLs. They sync with the script and survive backups, but a project with many generated visuals and layered shots grows accordingly and can reach the cloud API's 2.5 MB request limit; if a sync is refused as too large, export a backup and remove a few visuals or layers. Removing a visual also removes it from other synced devices on the next sync.
- Layered visuals are built from independent image generations (one background plate plus one cutout per planned layer), so they match the planned framing, wardrobe and lighting rather than being pixel-identical copies of a single frame. Layer cutouts rely on the image endpoint honouring a transparent background; when it returns a plain solid backdrop instead, Scripto removes it locally, and a layer that cannot be isolated is skipped with a note rather than failing the whole visual.
- Producer-sheet extraction, shooting-day estimates and call-sheet times are planning aids, not a substitute for a real schedule: page and minute figures are rough guides (about 55 minutes per script page, minimum 25 minutes per scene), and call times use a 30-minute cast prep buffer plus a 30-minute lunch break once four hours have passed since call. Review before distributing.
- Conflict handling is last-write-wins by `updatedAt` per script, not a character-level merge. If the same script is edited on two devices offline, the newer save wins and the older copy is replaced on the next sync.
- The sync key is stored in local storage on each device and is never sent anywhere except as the `Authorization` header to the sync endpoint. Anyone who knows the key can read and write that workspace, so use a long phrase you do not reuse.
- Old tombstones are kept so deletes keep propagating; they are tiny (id and timestamp).
- iOS is not built. Windows and Linux installers are configured and covered by the workflow, but were not compiled on this Mac.
- Dictation is English-only. Kroko is a fast community streaming model and will make more word errors on names, heavy accents or noisy rooms. Whisper Base (~161 MB) and Whisper Small (~376 MB) are offered as more accurate engines; Whisper is decoded phrase by phrase after a pause rather than word-by-word, and large downloads need a stable connection and free storage on phones. Even Whisper can mishear names or unusual words — use the AI context option or edit after dictating.
- Model downloads are one-time and run on demand: Kroko ~71 MB, Whisper Base ~161 MB, Whisper Small ~376 MB. The desktop app is ~28 MB because the on-device speech runtime is statically linked into the binary; no speech model is bundled.
- The offline formatter is rule-based and intentionally deterministic. Place inference can be over-eager on an action line that mentions a different room (e.g. *"she stares at the kitchen"* while already in the living room); delete the extra heading with undo, or turn on AI context for scene-aware formatting.
- Automatic **self-update** works on desktop. Android cannot self-install through Tauri's updater; download the new APK from GitHub Releases. In-app update checks on Android explain this.
- PDF/preview text is drawn in Courier (Windows-1252). Accented Latin characters work; non-Latin scripts become `?` in preview/PDF while remaining intact in the editor and backups. The dictation model outputs English Latin text.
- Fountain export covers core elements; Shot/General blocks become forced action lines, so use `.scripto` backups for full fidelity. Dual dialogue is not implemented.
- AI formatting sends finalized line text (not audio) to the endpoint you configure when enabled. Shot-list generation sends the script excerpt to the same chat endpoint, and **Generate visual** sends only that shot's concept prompt to the configured image endpoint; neither runs until you press the button. Low effort is requested but reasoning models can still add a second or two; if that matters, turn AI off for instant local formatting.
- Image generation needs an OpenCode Console balance (or another OpenAI-compatible Images endpoint); a Go subscription does not cover image models. Errors such as an empty balance, wrong model name or rate limit are shown inline with the concept prompt. A failed generation keeps the previous visual.
- Layered visuals cost more than flat visuals because each layer is a separate image call (up to five image calls for a four-layer shot, plus one chat planning call). Stand-in models, moving/resizing/recolouring layers, producer-sheet editing, stripboard planning and call sheets use no AI calls at all.
- Call sheets print through the system print dialog in the installed app (`print_window`) and through the browser's print dialog on the web. Export `.md` always works as a fallback and produces a plain Markdown copy of the document.
- Autosave is 450 ms with explicit flushes on Back, Done, close, quit and backgrounding; with cloud sync on, the cloud push follows the local save (and retries from the queue if the network is down). A hard crash inside that window can lose the last keystroke.

---

## Credits and licences

- Built with [Tauri 2](https://tauri.app), [React](https://react.dev), [Vite](https://vite.dev), [printpdf](https://github.com/fschutt/printpdf), [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx), [cpal](https://github.com/RustAudio/cpal), [ureq](https://github.com/algesten/ureq) and [lucide](https://lucide.dev) icons.
- Bundled UI fonts via Fontsource: **Fraunces** (display), **DM Sans** (interface) and **Courier Prime** (screenplay) — SIL Open Font License.
- **Kroko speech model:** *Kroko ASR Community English* streaming Zipformer, exported for sherpa-onnx by Kroko AI — <https://huggingface.co/Banafo/Kroko-ASR> — licensed **CC-BY-SA 4.0**. The four model files are redistributed unmodified on the `voice-model-v1` release; Scripto's own code is separate from the model.
- **Whisper speech models:** OpenAI Whisper *Base English* and *Small English*, converted to int8 ONNX for sherpa-onnx (k2-fsa/sherpa-onnx `asr-models` release) — OpenAI Whisper is **MIT** licensed. The six files are redistributed unmodified on the pre-release `voice-model-v2`; Scripto's own code is separate from the model.
- **Voice activity:** *Silero VAD* (`silero_vad.onnx`, MIT licensed — <https://github.com/snakers4/silero-vad>), distributed through the sherpa-onnx `asr-models` release and redistributed unmodified on `voice-model-v2`.
- App icon drawn by `scripts/make_icon.py`.
- Sample script **The Last Ferry** is original filler content written for this project.
