# Rinmukti new look: design

Date: 28 December 2026. Status: waiting for Heet's approval. Builds the look Heet approved into the real app. The roadmap rows M72 and M74–M81 come after this, each with its own plan.

The approved prototype is the reference for anything this document does not spell out:
[prototype.html](2026-12-28-new-look/prototype.html), its [art](2026-12-28-new-look/art/), and the scripts that draw the art (`land.py`, `art5.py`). Open the prototype through a local web server, not as a file.

## Why

Rinmukti is a hackathon entry, and people judge it. In the first ten seconds a judge should see one problem and one answer: cash falls short on a certain day, and one buyer paying fixes it. Today's screens look like any other dashboard and hide that moment.

The picture that carries it: money crosses a bridge to the day the bills are due. The missing arch is the shortage. A buyer's payment is the arch. The truck crosses once it is covered.

## Goals

1. A first-time visitor can say what Rinmukti does after the first screen of the landing page.
2. An owner who will run short sees on Today, without scrolling: the day, the amount missing, and who can close it.
3. When that buyer's payment is confirmed, the owner's open Today screen shows the arch drop in and the truck cross, without a reload.
4. Every screen uses the same ink, paper, type and controls. No teal or orange left anywhere.
5. Everything that works today still works, in English, Hindi and Gujarati, light and dark, phone and desktop.

## Not part of this

- New collections features (they are the M rows).
- New ways to contact buyers. Today uses the actions the app already has.
- Rewriting the layout of the roughly 25 working screens a judge rarely opens.
- Changing the menu's pages, roles or permissions.

It fails, even if it works, if a screen needs explaining, if colours stop matching, if the art makes pages slow on a cheap phone, or if the scene shows something the numbers do not support.

## Limits

- `CLAUDE.md`: 44px touch targets, 4/8px spacing, inner radius = outer − padding, contrast 4.5:1 (3:1 for large text) in both themes, `light-dark()` colours, skeletons instead of spinners, no AI attribution in commits.
- Text shown to people exists in all three languages. Tests fail otherwise.
- No new packages. No image or font requests to other sites from the browser.
- Public pages read no business data and make no sample requests (`publicPages.test.ts` guards this).
- "Paid" appears only after the gateway confirms.
- Nothing is run against the hosted database.

## Approaches

| | What changes | Good | Bad |
|---|---|---|---|
| A. New colours and type only | The shared stylesheet | Smallest and safest | No scene, no threads. Loses the part that was approved |
| **B. New base everywhere, rebuild the screens people judge (picked)** | The shared stylesheet, plus landing, sign in, Today, sample, Bills and the buyer's page | The whole app matches, and the effort goes where judges look | Lesser screens keep their old layout in new clothes |
| C. Rebuild every screen | About 8,600 lines | Everything custom | Most of the work lands on screens few people open, and the M rows would change several of them again |

B is my pick. All colours in the dashboard live in two stylesheets, so the new base reaches every screen in one step.

## The design

### 1. Shared base

- Replace the light and dark token blocks in `apps/dashboard/app/system.css` with one block using `light-dark()`. Keep the existing token names, so other files do not change. `data-theme` keeps setting `color-scheme`.
- Colours: cobalt ink on cream paper (values in the prototype's `:root`). Red (`--ask`) means only: the gap, what can close it, late, and errors. Money still to come is cobalt. "Good" and "warning" states become cobalt shades with an icon or words, never colour alone.
- Type, built in with `next/font`: Newsreader for headings and large amounts (Rasa for Gujarati), Hanken Grotesk for everything else, Noto Sans for Hindi and Gujarati text, JetBrains Mono only for the numbers in the water. The Hindi and Gujarati fonts load only for those languages.
- Sizes: reading text 16px, secondary text 14px, nothing smaller. Working-screen headings use 20, 25 and 32px. Only the big headline on landing, sign in, Today and the sample is larger, as in the prototype.
- Controls: 44px minimum, 12px corners. Cards lose their shadow.
- Logo, app icons, `themeColor`, `manifest.ts` and `offline.html` move to the new colours. The logo becomes the word in Newsreader with a single arch as its mark.
- Theme switch: keep the current button and its cookie, and add the Skiper26 circle reveal through the browser's View Transitions, without a package.

### 2. The scene

One component, `Scene`, used on landing, sign in, Today and the sample. Inputs: which arches are missing, how many are filled, where the truck stands. It is decorative (`aria-hidden`); the words beside it always say the same thing.

- Images go to `apps/dashboard/public/art/`. The first screen's images load at once, the rest lazily.
- The numbers in the water are the sample's amounts on public pages, and the owner's own open bill amounts on Today. They redraw only while visible.
- With reduced motion, arch and truck change place without moving.

### 3. The threads

One component, `CashThreads`, draws the picture on Today and in the sample: money you'll have on the left, what you must pay on the right, the gap in red, and the buyers who could close it. It loads after the page's text, with a skeleton of the same size.

- Tapping a buyer, or dragging them to the gap, previews the result: covered, or how much is still missing. A preview never saves or sends anything.
- Every buyer is a real button, so keyboard and screen readers get the same preview. "Show as table" lists the same numbers.
- More than four sources or payments are grouped ("4 buyers, by Friday"). At most five buyers who could help are shown, largest first, with a link to the rest.

### 4. Data for Today

`forecastCash` in `packages/core/src/cashForecast.ts` already finds the short day and whom to call, but not what is in the balance. Add one field, `shortfall`, which is null when nothing runs short:

- `by`: the first short day. `missing`: the amount to keep minus that day's balance.
- `coming`: money counted on by that day, by buyer, with dates.
- `going`: payments up to that day, with names and dates.
- `canHelp`: every buyer whose due, undisputed, unpromised and uncounted bills could be asked for by then. These are the same rules the current `call` list uses.
- The figures must add up to the paisa: start balance + coming − going = that day's balance. A test checks this, along with promises, disputes, instalments and an amount to keep.
- When a later day is worse, Today adds one line: "It grows to {amount} by {date}."

No new route and no database change. The field travels inside the existing `/api/owner/cash` answer.

### 5. Screens

**Landing (`/welcome`).** As in the prototype: hero scene, the scroll story, the file import, the closing band. The main button opens the sample. The honest list of what is real, what needs setup and what is practice only stays, in the new style.

**Sign in (`/login`, and the frame shared by register, recover and join).** Scene beside or above the form. On sign in, each PIN digit restores an arch and the truck crosses on success. The fields, the errors, the optional mobile number and the server check stay as they are. The scene knows only how many digits were typed.

**Sample (`/sample`).** Becomes the Today screen on made-up data, in the browser only: pick a buyer, read the reminder and choose its language, open the buyer's phone, pay, confirm the practice payment, watch the gap close. It replaces the four-step walk and keeps its rules and tests: the payment counts only once confirmed, and nothing is sent.

**Today (`/`, called Overview now).** What leads depends on the forecast:

| State | What leads the page |
|---|---|
| Will run short | "₹1,80,350 short on Saturday", the threads, then the scene with the arch missing |
| Short only if likely-late buyers do not pay | Same layout, worded "could be", counting only the careful case |
| Enough cash | "Covered until {date}", the scene whole, the truck across |
| No bank balance yet | One line asking for it, with the scene unfinished |
| No bills yet | The three first steps |
| Role without cash access | Their calls and bills first, no cash figures |

- Picking a buyer offers the actions the app already has: call them, or open their page. Buyers already on the Calls list also get the ready WhatsApp message made there, or the reason it is blocked.
- Under it, as now: calls for today, owed, overdue, received, days to get paid, likely late, and reminders and promises. The page's notices stay.
- While Today shows a shortage and the tab is visible, it asks for fresh figures every 15 seconds. That is what makes goal 3 work. The forecast already adds a confirmed online payment to the balance on the same day (`balanceToday` in `packages/db/src/cash.ts`).

**Bills (`/receivables`).** The prototype's list: tabs, search, and a bar for how late each bill is. Red marks late bills. All current filters, columns and actions stay.

**Buyer's page (`packages/api/src/pages.ts`).** New colours and type, with a small scene on top that is missing its arch until the bills are paid. Pay is the first button. It is two flat pictures of at most 40 KB each, served by the API. The page uses fonts already on the phone. Checkout, receipts, disputes, instalments, promises, history and stop pages get the same style.

**All other screens.** New base only. I open each one in light, dark and phone width, and fix what looks broken.

### 6. A generic sample business

The demo is a Surat weaving company today. The visible name becomes "Sample Traders (fictional)" and buyers get general names (Traders, Stores, Supplies, Exports), swapped one for one so every amount and date stays the same. "You sell cloth in Surat" goes from the public sample.

The sign-in code stays `TAPI`, because receipts, scripts, docs and about 25 tests use it and it is not tied to any design. An already filled database, including the live site, keeps its old names until it is seeded again. I will not do that without being asked.

## How we know it works

- All current tests and both type checks pass, plus new tests for `shortfall` and the sample's steps.
- A browser run, on the local demo only: landing → sample → covered, sign in, Today short, pay as the buyer on a phone-size window, and Today closing the gap on its own.
- Every screen opened in light and dark at 390px and 1440px: no sideways scrolling, no page errors. Landing, sign in, Today and the buyer's page also in Hindi and Gujarati.
- Contrast measured for every text colour in both themes.
- Weight on a phone: landing at most 600 KB of images, buyer's page at most 60 KB in all.
- Production build passes.

## Order of work

1. Shared base, then a look at every screen.
2. `shortfall` with its tests.
3. Scene and threads.
4. Today, then the sample.
5. Landing and sign in.
6. Bills and the buyer's page.
7. Generic sample business, new screenshots in the README and docs, full check.

The app works after each step.

## Calls I made, for Heet to correct

- The sample business becomes generic, and the code `TAPI` stays.
- Today refreshes itself every 15 seconds during a shortage.
- "Overview" is renamed "Today".
- The new sample replaces the four-step one instead of sitting beside it.
- Headlines on the four show screens go beyond the 32px rule, as in the approved prototype.

## Left to the builder

File names, how the prototype's canvas code is split up, exact Hindi and Gujarati wording (checked by a speaker before the demo), skeleton shapes, and small layout choices the prototype does not show.
