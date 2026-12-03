# UI Craft Playbook: Breaking Out of Generic AI Slop

This guide documents the concrete process, visual mechanics, and verification steps used to turn generic SaaS cards into a cohesive, tactile interface (specifically the Anodized Cover-Tint direction chosen for OmniScrobbler). Follow this playbook on future screens or future projects.

## 1. Why the First Attempts Looked Like AI Slop

Typical LLM output fails for four predictable reasons, all visible at a glance before reading a single label:

1. **Same wireframe, different CSS skin.** Cloning one vertical stack (header bar, bordered box, bullet list, button row) across multiple themes only swaps hex values. If blurring the colors makes every layout look identical, the design has not changed architecture.
2. **Flat matte panels with zero light physics.** Putting a 1px `#262a33` border around `#16181d` reads as a dead wireframe box. Real dark UI uses directional light from above: a faint bright top rim (`inset 0 1px 0 rgba(255,255,255,0.14)`), slightly lighter top background stop than bottom, and recessed (`inset 0 1px 2px`) input wells.
3. **Default `system-ui` typography and loose numbers.** Unconfigured system fonts, mismatched tracking, and jittering proportional digits inside timestamps or steppers scream boilerplate.
4. **Zero domain anchors.** Media tools without cover/poster geometry, dev tools without monospace status codes (`SENT`, `VOID`), or audio/playback surfaces without artwork-derived ambient glow look disconnected from what the user is actually doing.

## 2. The Five-Step Design Process That Fixed It

### Step 1: Pick One Primary Job and Cut Everything Else

Decide what the user opens the view to verify in two seconds.
- On OmniScrobbler's popup: Is this site tracking, what episode/chapter did it catch, and did my last items sync?
- Anything used once a month (backup export, raw rules, AI API keys) leaves the main card and moves into Settings.
- Remove raw telemetry decimals (such as `99%` bars) unless exact precision drives a user action. Visual state + episode number (`S1 E12`, `SENT`, `VOID`) communicates faster with half the noise.

### Step 2: Anchor in Real Domain References Before Writing CSS

Do not invent aesthetics from scratch:
- Study real craft leaders in the exact domain (for OmniScrobbler: Pano Scrobbler for media-first card warmth and zero-percentage simplicity, Linear and Raycast for anodized dark surfaces and command clarity, physical hardware or editorial print when exploring alternatives).
- Name one concrete physical or editorial metaphor (`Anodized Cover-Tint`) so every border radius, font weight, and shadow has a reason to match.

### Step 3: Build Depth With Three Optical Layers

Replace flat `#15171a` panels with stacked light:

1. **Behind-poster spotlight + outer card glow (atmosphere):**
   Layer a directional radial spotlight right behind the poster artwork on the hero card so the cover illuminates adjacent text, backed by an outer blurred radial aura behind the container.
   ```css
   .hero-wrap::before {
     content: '';
     position: absolute;
     inset: 2px 6px -6px;
     border-radius: 20px;
     background: radial-gradient(circle at 18% 45%, var(--spot), var(--glow-b) 65%, transparent 100%);
     filter: blur(18px);
     z-index: 0;
     pointer-events: none;
   }

   .hero-card {
     background:
       radial-gradient(240px 140px at 14% 42%, var(--spot), transparent 72%),
       linear-gradient(155deg, var(--card-top) 0%, var(--card-bot) 100%);
   }
   ```
2. **Top-edge specular highlight (machined bezel):**
   Light hits the top edge of elevated dark surfaces.
   ```css
   .surface-elevated {
     background: linear-gradient(180deg, rgba(28, 20, 24, 0.96) 0%, rgba(16, 12, 15, 0.98) 100%);
     border: 1px solid rgba(255, 210, 222, 0.12);
     box-shadow:
       inset 0 1px 0 rgba(255, 255, 255, 0.15),
       0 26px 56px -12px rgba(0, 0, 0, 0.82);
   }
   ```
3. **Recessed control wells (tactile interactivity):**
   Steppers, segmented bars, and badges sit inside darker pockets (`rgba(12, 8, 10, 0.42)`) rather than floating with heavy white outlines.

### Step 4: Deliberate Type Pairing and Micro-Alignment

Use distinct voices by role instead of one font everywhere:
- **Display & titles (`Space Grotesk` or `Plus Jakarta Sans`):** crisp geometric titles (`font-weight: 600` to `700`, tight `-0.02em` tracking).
- **Editorial poster / badge accents (`Instrument Serif`):** short markers (`Ep 12`) tucked inside a `48x68` portrait cover plate give cinema character without bloating height.
- **Telemetry, counts, and status (`IBM Plex Mono` + `font-variant-numeric: tabular-nums`):** site domains (`crunchyroll.com`), episode counters (`S1 E12`), and short uppercase state stamps (`SENT`, `VOID`) align vertically and stay scannable at `0.68rem`.

### Step 5: Build Two-Column Scannable Log Rows

Every secondary row needs one primary read and one trailing confirmation:
- Left anchor: small rounded swatch (`28x28`, `border-radius: 7px`) giving instant show recognition without large cards.
- Center: title (`0.83rem`, high contrast) stacked tightly over muted metadata (`webtoons · 3m ago`).
- Right: single monospace token (`SENT` in emerald `#34d399`, `VOID` in muted slate) right-aligned, zero wrapping, subtle hover lift (`rgba(255,255,255,0.045)`).

## 3. Repeatable Anti-Slop Prompt & Checklist

When asking an agent (or reviewing your own build) on a new UI task, demand these checks before writing application components:

1. **Prototype 3 to 6 structurally distinct directions in a single HTML file first**, not 1 component styled with Tailwind defaults. Reject any concept whose DOM skeleton is identical to another concept.
2. **Require light, shadow, and domain anchors** (ambient glow, top specular rim, artwork/status geometry, intentional font pairing).
3. **Render and inspect an actual browser screenshot** (`chrome --headless=new --screenshot=...`), read the pixels directly, and fix wrapping titles, uneven grid heights, cramped padding, and dead states before touching Svelte or React code.
4. **Cut filler prose and AI writing tells**: no explanatory paragraphs explaining obvious controls, no em dashes, no rounded rainbow gradients without a physical or artwork reason.

## 4. Visual Verification Loop

Never accept HTML or CSS from code inspection alone:

```powershell
& "C:\Program Files\Google\Chrome\Application\chrome.exe" `
  --headless=new --disable-gpu `
  --user-data-dir="$env:TEMP\osm-headless" `
  --window-size=1440,2100 --virtual-time-budget=3000 `
  --screenshot="preview.png" "file:///path/to/ui-concepts.html"
```

Open `preview.png` and verify:
- Card headers sit on single lines without wrapping into two rows.
- Glow radius radiates softly behind cards without clipping at container bounds (`overflow` check).
- Every interactive toggle (`aria-pressed`, tab pill, stepper, toast cancel) visually changes state on screen.
