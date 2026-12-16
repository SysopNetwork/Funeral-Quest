# Funeral Quest — Gameplay Reference

This is the authoritative list of the original game's mechanics, taken from Seth A. Robinson's source in `REFERENCE/FuneralQuest/`. Every rule here was read from the code itself, not from the design doc or the help pages. Where those sources disagree with the code, the code wins.

The modern implementation must reproduce these rules. Any change has to be recorded in **§14 Intentional Deviations** together with its reason.

File names refer to `REFERENCE/FuneralQuest/source/` unless another path is given. Data files (`*.txt`) live in `REFERENCE/FuneralQuest/dist/`, and scripts (`*.c`) in `dist/script/`.

---

## 0. Random-number semantics (matter for every formula below)

The compiled helpers come from `shared/all.cpp`. `Allold.cpp` is **not** compiled; its versions differ, so ignore them.

| Call | Range | Notes |
|---|---|---|
| `random(n)` | integer `0 … n-1` | Mersenne Twister (`shared/CRandom.cpp`); `random(0)` returns 0 |
| `random_range(a, b)` | integer `a … b` **inclusive** | returns `a` if `a == b` |
| `frandom(x)` | float `0.0 … x` inclusive | `rand()/RAND_MAX * x` |
| `get_random_yes_no(L, w)` | boolean | `L' = L + int((50 - L) * (1 - w))`; true when `random(100) <= L'` |

`get_random_yes_no` pulls the chance `L` toward 50 by the fraction `(1 - w)`. With `w = 0.98` the chance is almost exactly `L`.

**The arithmetic is 32-bit `float`**, which changes results. For example, `1.0f - 0.90f` is `0.100000024f`. At `w = 0.90` (risk events):
- A luck of 100 gives `L' = 95`, so rolls 0–95 succeed: **96%**. Double precision would give 96 and 97%.
- A luck of 1 gives `L' = 5`: **6%**.

`TESTS/unit/rng.test.ts` pins this behavior.

---

## 1. Core loop and premise

Funeral Quest is a daily-turn multiplayer game in the style of LORD and other BBS door games. Each player runs a rival funeral parlor in the town of Deathville.

1. The player logs on. The first screen is the newspaper (front page, crime section and top sellers).
2. On the first visit of each game day the "morning coffee" screen appears and the day's turns are granted (§3).
3. From the desk the player chooses **Wait for customer**, which costs a turn only when a real customer arrives (§4). They can also travel the **Town Map** to the locations in §6–§11, or read news, rankings and mail.
4. The day ends when turns run out ("closing time"). The player comes back the next real day.

**Win condition:** the player with the most total **Bury Points (BP)** ranks first. In tournament mode the leader on the final day is declared the winner (§12).

### Player stats that matter

| Field | Meaning |
|---|---|
| `i_exp` | **Total BP**, which is the ranking score |
| `i_sp` | **Today's BP**. It resets daily and is the currency for Yang's food. It also shields BP losses (§5.6) |
| `i_turns` | Customers the player can still see today |
| `i_luck` | 1–100; affects risk events (§4.2) |
| `a_coffins[0..2]` | **Casket sales tags**: wood, silver and gold. Tags are the spendable currency, used at the store, the university, the bank, by the arson twins and for `/give` |
| `i_plots` | Total burials. They decide who strikes first in a fight, and arson burns them |
| `i_psych` | Psychology level, which unlocks negotiation insight (§5.2) |
| `i_strength`, `i_hp`, `i_hp_max` | Combat stats (§9.3) |
| `i_transportation_type` | Hearse index, which grants bonus turns (§8.1) |
| `i_player_fights` | Parlor visits used today |
| `i_yangs_sent`, `i_tags_recieved_today` | Daily limits |
| `b_police_protected` | Cannot be visited or attacked (§9.3) |
| `b_kicked_out_of_yangs` | Banned from Yang's until the next day |
| `a_custom[200]` | Script-defined values. Indices 0–4 are used, see the table below |

**Script slots `a_custom[0..4]`.** Each slot holds one value:

| Index | Holds |
|---|---|
| 0 | Fire alarm (0 or 1) |
| 1 | Safe (0 or 1) |
| 2 | Padlock (0 or 1) |
| 3 | Number of lockpicks owned |
| 4 | Padlock strength (0–100) |

**Vestigial fields**, which are stored but never affect gameplay:
- `i_money`: set to the starting money (500) and sent to the client, but nothing changes it.
- `i_karma` and `i_rating`: shown in the player editor only. The karma display is commented out, and the rating *text* is derived from rank (§13).
- `b_can_be_attacked`: an editor checkbox that no gameplay code reads.
- `b_want_email`.

---

## 2. Accounts and logon (`new_user.cpp`, `funeral.cpp`, `security.cpp`)

### New player validation

| Field | Rule |
|---|---|
| Logon name | 3–20 characters, unique, compared case-insensitively |
| Display name | 3–20 characters, unique, compared case-insensitively; dangerous characters stripped and the swear filter applied |
| Parlor name | 3–20 characters; same stripping and filter |
| Password | 1–20 characters, entered twice and must match |
| Email | 4–45 characters, required ("only used for game purposes") |
| Sex | Male or female; drives all pronoun text |

The **server** refuses new players only when the game is full: active players ≥ the configured maximum (default 800). The logon banner also asks the client to hide sign-up on game day 0 and on the day after a tournament ends (`st_no_more`), but **only the client enforces that**, as the source comments admit. The rebuild enforces it on the server.

### Starting values (from settings)

| Stat | Default |
|---|---|
| Money | 500 (vestigial) |
| Karma | 50 |
| Rating | 40 |
| Luck | 50 |
| HP | 10 |
| Strength | 3 |

The starting-tag settings (wood 5, silver 2, gold 0) and starting plots exist in the settings dialog, but their assignment is **commented out**. New players actually start with **0 tags and 0 plots**.

On creation the server broadcasts "X has just moved into town!", adds a front-page news item ("A new parlor (P) run by X has been opened!"), and shows the player the news.

### Logon

- The password is compared in plaintext with case-sensitive matching (`compare`); the logon name is compared the same way.
- With `b_ip_check` on, **one player per IP per day** is enforced, for both new accounts and logons. Accounts with `b_always` set skip the check.
- Max online at once: a setting, where 0 means no limit.
- The server blocks the logon if another player is currently inside this player's parlor (the lock in §9.3): "Someone is currently poking around your parlor…"
- On logon the server broadcasts "X logged on." and shows the news. Messages queued while the player was offline are loaded (§12.3).
- **Inactivity kick:** a logged-in player is dropped after 4 idle minutes (setting); anonymous sessions after 1 minute.

---

## 3. New day (per player, lazily on first visit) — `commands_newday.cpp`

This runs the first time the player reaches the main screen on a new game day (`i_day_last_logged_on != game_age`). It also runs if maintenance happens while the player is online ("You wake up the next morning, still at your desk").

1. `turns = turns_per_day` (default **15**). Unused turns are lost.
2. `turns += hearse bonus turns` (§8.1).
3. Today's BP (`i_sp`) is set to 0, the Yang's ban is cleared, visits used is set to 0, and police protection is removed.
4. `newday_player.c` runs; it is empty by default and is a hook for the server admin.
5. If the tournament ends today: turns = 0 and visits are set to the maximum, so nothing is playable.
6. Greeting text follows; first-ever logons get "Welcome to Funeral Quest".

---

## 4. Wait for customer — `commands_customer.cpp` (the backbone)

The server makes these checks in order:

1. `turns < 1` → a random "closed" message (3 variants, `closed.swf`).
2. `frandom(1) < normal_odds` (default **0.08**) → **Special event** from `events.txt` (§4.1). **No turn is spent.**
3. Otherwise a random customer is generated (§5.1), then:
   - `frandom(1) < luck_odds` (default **0.08**) → **Risk event** (§4.2). **No turn is spent.**
   - Else `frandom(1) < script_odds` (default **0.05**) → **Script event** (§4.3). **No turn is spent.**
   - Else **one turn is spent** and the negotiation begins (§5).

Only real negotiations cost turns. The "no customer showed up" branch (`no_customers.txt`) exists in code but is disabled.

### 4.1 Special events (`events.txt`)

Events are grouped into BP brackets with `range|low|high`, matched against the player's total BP. One `start_entry` in the bracket is chosen uniformly. Each entry has a `message`, an optional `set_pic`, and `mod_bp`, `mod_luck` and `mod_turns`, each given as `low|high` and rolled with `random_range`. BP changes go through `exp_mod` (§5.6), luck is clamped to 1–100, and turns are clamped at ≥ 0. The default file has one bracket covering everything.

### 4.2 Risk events (`risks.txt`)

A uniformly random risk is chosen: for example, the mother asking about her daughter's ruby ring. Each risk defines start, success, fail and "normal" text, plus a picture and background for each. The player has two buttons:

- **Normal (safe) choice:** gain `random_range(4, 10)` BP.
- **Risk:** success if `get_random_yes_no(luck, 0.90)`. A success gains `risk` BP (setting, default **50**); a failure loses `risk` BP through `exp_mod` (§5.6).

Text placeholders are `*SIR*` (sir/ma'am), `*NAME*`, `*PARLOR*` and `\n`.

### 4.3 Script events (`script_event.c`)

There is a 50/50 split between `events/arson.c` (§10.1) and `events/bonus_tag.c`.

**Bonus tag:** the player finds one random tag (wood, silver or gold, uniform) "behind the" davenport, shed, desk, embalming fluids, stereo or parlor.

---

## 5. Customer negotiation — `create_customer.cpp`, `commands_complicated.cpp`

### 5.1 Customer generation

| Attribute | Rule |
|---|---|
| Customer sex | 50/50 |
| Customer age | range = `1 + random(3)`, so teen, adult or old, **never a child**. Teen 15–19, adult 28–40, old 60–99 |
| Deceased sex | 50/50 |
| Deceased age | range = `random(4)` (child 7–11, teen, adult or old) |
| Relationship | From the customer × deceased age-range table below |
| Income | `random(4)`: poor, average, rich, super rich |
| Budget `money_to_spend` | Poor 801–2800, average 1900–5400, rich 3700–7530, super rich 4600–18500 (inclusive) |
| Loved the deceased | 50/50 |
| Mood | `frandom(10)`. 0 is calm, 10 or more and they walk out |
| Cheapness (resistance) | `frandom(10)` |
| Death method and object | Random from the kill-text tables (for example "smashed by a fridge") |
| Desired casket | `random(3)` (wood, silver, gold), re-rolled until the casket price ≤ the budget |
| Picture | Chosen by sex and age: `people/m_teen*`, `m_adult*`, `m_old*`, `f_*` and so on. Background `background_1..4` at random |

**Relationship table.** "Lover" and "spouse" are only possible when the sexes differ.

| Customer \ Deceased | Child | Teen | Adult | Old |
|---|---|---|---|---|
| Teen | sibling | sibling (1/3 lover) | parent (1/3 lover) | grandparent |
| Adult | child | child (1/3 lover) | sibling, or spouse when roll > 3 | parent (1/6 lover, 1/6 spouse) |
| Old | grandchild | grandchild (1/10 lover) | child (1/10 lover, 1/10 spouse) | spouse if the sexes differ, else sibling (1/6 lover, 1/6 sibling) |

A note on the adult × adult case: the source has a nested "lover/friend" branch that can never run, because it tests `random == 1` inside a `> 3` block. The actual result is sibling, or spouse when the roll is above 3 and the sexes differ.

**Casket prices** (`online_struct.h`): wood **$800**, silver **$2,600**, gold **$5,300**. The bill is the casket price, plus every soft-sell item bought, plus every hard-sell upgrade bought.

### 5.2 Psychology insight (applied once when the customer appears)

Each check uses `get_random_yes_no(chance, 0.98)`. They are evaluated in this order:

| Requires psych | Chance | Effect shown |
|---|---|---|
| any | `20 + psych*13` | "You successfully analyze their resistance" → the bill shows `(Resistance: cheapness*10 %)` |
| > 0 | `psych*14` | Mood reading: "seems heartbroken" (loved) or "seems guilty" (didn't love) |
| > 4 | `psych*15 - 65` | **Spending limit doubled** (`money_to_spend *= 2`) |
| > 1 | `psych*15 - 25` | "You estimate they're worth about $X" (shows the budget) |
| > 2 | `psych*15 - 35` | **Resistance cut in half** (`cheapness *= 0.5`) |
| > 3 | `psych*15 - 50` | **Mood cut in half** (`mood *= 0.5`) |

If nothing triggers: "You are unable to analyze anything extra about them."

The **mood labels** come from the mood value, and the set depends on whether the customer loved the deceased. Each band is whole-number inclusive, and the first match wins:

| Mood | 0–1 | 1–2 | 2–3 | 3–4 | 4–5 | 5–6 | 6–7 | 7–8 | 8–9 | 9+ |
|---|---|---|---|---|---|---|---|---|---|---|
| Loved | In Shock | Dazed | Confused | Crying | Numb | Disturbed | Frustrated | Irked | Angry | Pissed |
| Didn't love | Chipper | In a hurry | Natural | Tight Lipped | Nervous | Frustrated | Annoyed | Irked | Angry | Pissed |

The mood label is a free tell about the loved flag. That is how a player decides between Guilt and Sympathy without psychology.

### 5.3 Actions (five buttons)

| Button | Effect |
|---|---|
| **Soft Sell** | Offers a random item from `soft_sell.txt`; repeats are possible. If `frandom(10) < cheapness` they refuse, `mood += 0.4 + frandom(0.7)`, and they leave at mood ≥ 10. Otherwise, if bill + price > budget: when mood > 9 they leave ("over my limit"), else `mood += 0.4 + frandom(1)` and they say "how about something cheaper". Otherwise they buy it |
| **Hard Sell** | Wood → silver (+$1,800) or silver → gold (+$2,700). If the casket is already gold, this becomes the **next upgrade in `hard_sell.txt` order** (list order matters). They refuse if `frandom(10) < cheapness` **or** `cheapness > 8`; casket refusal adds `mood += 0.6 + frandom(1)` and upgrade refusal adds `0.7 + frandom(1)`; they leave at ≥ 10. The affordability check is the same as soft sell; an unaffordable upgrade at mood > 9 uses the "pissed" exit. Once every upgrade is bought: "has already bought everything big you can think of" |
| **Guilt** | Leave immediately if mood ≥ 10 already. `mood += frandom(1)`. If they **loved** the deceased, `mood += 1 + frandom(2)` (backfires). Otherwise `cheapness -= 0.7 + frandom(2)`, clamped to 0–10 |
| **Sympathy** | Leave immediately if mood ≥ 10. `mood += 0.4 + frandom(1)`. If they **didn't love** the deceased, `mood += 1 + frandom(2)` (backfires). Otherwise `cheapness -= 0.7 + frandom(2)`, clamped to 0–10 |
| **Done** | Finish the sale (§5.4) |

**Text quirks kept from the original:**
- When a **soft-sell** customer storms out over the limit, the player's own pitch is dropped from the screen. The original passed an empty buffer there. A hard-sell walk-out keeps the pitch.
- An unaffordable **upgrade** at mood above 9 uses the plain walk-out lines, not the "over my limit" lines.

The engine implementation is `SRC/server/engine/negotiation/`, pinned by `TESTS/unit/negotiation.test.ts`.

### 5.4 Finishing a sale

- `BP = int(bill * 0.0064)`. Bonus BP, checked in this order:
  - bill == budget exactly: **+200**. The news reports "X makes a perfect sale, the industry is in awe."
  - within $50 of the budget: **+trade_bonus + 10** (default 35).
  - within $100: **+trade_bonus** (default 25).
- The player gains BP through `exp_mod`, **+1 tag of the final casket type**, and **+1 plot**.
- The cafe TV announces any sale above 69 BP.
- **Disconnecting mid-sale** completes the sale automatically, and the player gets a "you fainted, woke up with N BP" message at the next logon. A crash or disconnect never loses a sale.
- The design doc's `glo.i_plot_sp` and `a_casket_sp` ("sell points" per casket) are used only by the legacy `command_accept` path, which the modern flow never calls.

### 5.5 Customer walks out

When the customer leaves angry, the TV says "A {income} {young} {man} just left {parlor} looking pissed." If more than one player exists, the customer goes to a **random other player**. That player receives a queued message and **5–9 BP** (`5 + random(5)`) for "stealing this sale".

### 5.6 BP arithmetic (`funeral_util.cpp`)

- `exp_mod(v)`: adds `v` to both today's BP and total BP. **Negative changes can't take today's BP below 0, and the loss is capped at today's BP.** A player can therefore only lose BP earned today, through risks or event penalties.
- `exp_mod_force_total(v)`: used by combat. Total BP really does go down even when today's BP is 0. Both values are clamped at ≥ 0.

---

## 6. Town map locations

The Town Map is drawn by the client from `welcome.swf`. Its locations are:

| Location | Server handler | Status in the original |
|---|---|---|
| Your parlor (desk) | `command_main` | Main hub |
| Pale Horse Cafe | `commands_bar.cpp` | Chat, §11 |
| Yang's (Chinese food) | `commands_yangs.cpp` | §7 |
| Bank | `commands_bank.cpp` | §8.2 |
| Di-Mart store | `command_store.cpp`, `store_*.c` | §8.1 |
| Spirit University | `commands_spirit.cpp` | §8.3 |
| Parlors (rivals) | `commands_comp.cpp`, `commands_battle.cpp` | §9 |
| Hospital | `command_hospital.cpp` | Flavor only ("I don't recall you having a pick-up today") |
| Church | `commands_church.cpp` / `script/public/church.c` | Flavor only (Father Smyth) |
| City Hall | `commands_city_hall.cpp` | Had a server handler, but the Flash map has **no City Hall button**, so it was unreachable. Not on the modern map |
| Graveyard | request 35 defined, **no handler** | An idea from the design doc that was never built |

---

## 7. Yang's — food as luck warfare (`commands_yangs.cpp`)

| Order | Cost | Effect | Limits |
|---|---|---|---|
| #1 Lucky Dragon (for here) | 5 today's BP | +10 own luck (not clamped) | Only allowed when luck < 40 |
| #2 Lucky Sparrow (delivery) | 20 today's BP | Target +5 luck | Shares the daily delivery limit |
| #3 Cursed Tiger (delivery) | 20 today's BP | Target −10 luck | Shares the daily delivery limit |

- The daily delivery limit is `yangs_per_day`, default **1**. Players can't send food to themselves.
- The player may write a custom fortune. If they leave it blank, a random fortune comes from `yangs.txt` (tiger) or `yangs_nice.txt` (sparrow), using the target's BP bracket.
- The target is notified through the message queue, offline or not. The TV runs a "Yang's commercial".
- The tiger has a 25% chance of one of four Yang's news stories.
- "Get Bitchy" when deliveries are used up gets the player kicked out of Yang's for the rest of the day.
- The costs use `exp_mod`, so they come out of today's BP; the server checks `i_sp` first.

---

## 8. Economy

### 8.1 Di-Mart store

**Hearses**, paid in gold tags (`transportation.cpp`, hard-coded):

| # | Hearse | Price | Bonus turns per day |
|---|---|---|---|
| 0 | Bicycle | 4 (starting vehicle) | 0 |
| 1 | Budget Hearse | 12 | 2 |
| 2 | Medalist | 30 | 4 |
| 3 | Statesman | 50 | 7 |
| 4 | Crown Sovereign | 80 | 10 |

The trade-in value is half the current vehicle's price, so a purchase costs `price − current/2`. Buying a hearse also grants its bonus turns immediately. Sideways and downward purchases are allowed, and so is re-buying the hearse you already own: it costs half its price and grants its bonus turns again. That is the original's behavior, kept.

**Supplies** (`store_supplies.c`): a Lockpick costs 1 gold tag and stacks.

**Security** (`store_security.c`):

| Item | Cost (gold tags) | Effect |
|---|---|---|
| Heavy Padlock | 6 | Strength 100. Visitors need a lockpick. Only one may be owned until it breaks |
| Smoke Detector | 8 | Arson succeeds only 20% of the time (§10.1). One per parlor |
| Safe | 6 | Tags can't be stolen or burned. One per parlor |

### 8.2 Bank — tag exchange (`commands_bank.cpp`)

The exchange values are **wood 1, silver 2, gold 4**. Converting N tags gives `floor(N * from / to)` and consumes only the tags that were actually converted. Converting to a lower tier multiplies. "All to wood" and "All to gold" do a full conversion; for gold, the remainder stays as wood. Players see their tag counts on screen.

### 8.3 Spirit University (`commands_spirit.cpp`)

Classes are paid in gold tags.

| Class | Cost | Effect |
|---|---|---|
| PSY (Social Psychology) | `4 + 2*psych` | psych +1. Unlocks, in order: mood reading, financial estimation, halving resistance, halving mood, doubling the limit (§5.2) |
| PE (Physical Education) | `int(hp_max * 1.2)` | hp_max +4 or +5 |
| ST (Strength Training) | `strength * 3` | strength +1 |

The **Library** has **Old Papers** (read the front page of any past day from 1 to game_age−1) and the **Book of Deeds** (`deeds.txt`: tournament winners, plus a "glimmer of hope" line about the current leader if empty).

Psychology levels are displayed 1-based everywhere (the stats screen shows `Level psych+1`), so after the first PSY class the message says "raised to 2".

---

## 9. Player vs player — visiting rival parlors (`commands_comp.cpp`, `commands_battle.cpp`)

### 9.1 Parlors menu

- **Look**: the rankings list without police-protected players.
- **Visit**: pick a rival by name. Each visit uses one of `visits_per_day` (default **2**).

### 9.2 Approach checks (no visit is used if any of these fail)

- The target is yourself → "This parlor looks strangely familiar", go home.
- The target is **online** → "talking earnestly to a young couple… perhaps later."
- The target is **police protected** → cops are present, leave.
- Another player is already "locked" onto the target → "X's mine first", come back later.
- Otherwise a visit is used, **the target is locked**, and the parlor appears dark. The player sees the target's hearse.

### 9.3 Break-in

1. **Try Door.** If there's a padlock, a lockpick is needed. Each pick lowers the padlock strength by `random_range(5, 10)` and **always consumes the lockpick**. At strength ≤ 0 the padlock is destroyed. The owner is notified either way.
2. **Inside.** If there's a safe, Steal is not offered. The player sees the target's hp_max.
3. **Steal.** A random tag type is picked. If the target has some, `random_range(0, 3)` of them are taken, capped at what the target holds; if the target has none of that type, nothing is taken. The thief is **always** caught and flees. The owner gets a message with `man_prowl.swf`.
4. **Attack.** Both sides start at full HP.
   - **First strike** goes to the attacker if `attacker.plots > defender.plots`; otherwise the defender hits first.
   - Damage per hit is `int(frandom((str+1)/2) + (str+1)/2)`.
   - The attacker has a 1/10 chance of a **soul smash** (×2 damage). The defender misses on 1/20, or on a 0 roll.
   - The attacker may **Run** at any turn: they escape and the victim is notified.
   - **Attacker wins:** the defender becomes police protected; up to `random_range(0, 4)` tags of one random type are stolen; the attacker gains `int(loser_total * 0.02)` BP and the loser loses `int(loser_total * 0.01)` (`exp_mod_force_total`). The attacker may then yell a taunt, which goes to the crime news ("X brutally assaulted Y! '…' justified X") and to the victim's message queue.
   - **Defender wins (self defense):** the defender gains `int(attacker_total * 0.01)` BP and the attacker loses `int(attacker_total * 0.005)`. The attacker lands in the hospital.
   - **If the attacker disconnects mid-fight, nothing happens.** The fight is abandoned and the lock is released with the session. The code that would treat a disconnect as a loss (a "fainted while fighting" message and a self-defense crime story) is present but **commented out** in `online_util.cpp` `online_delete_guy`, so it never runs. The modern engine keeps this behavior unless Mark decides otherwise (§14 D10).
   - The TV announces any hospital trip.

---

## 10. Hostile script events

### 10.1 Arson (`events/arson.c`, a random Wait-for-customer event)

"The Twins" offer to burn a rival's parlor for **6 gold tags**.
- The target must exist, not be yourself, and **not be online**.
- If the target has a smoke detector, an 8-in-10 chance stops the fire (it is put out; the target gets +3 gold tags and the news reports it). The attacker still pays.
- Otherwise the target loses `int(plots * 0.05)` plots, and **all wood tags** unless they own a safe. A front-page story runs (2 variants), plus the TV and a queued message for the target.

**Original bug:** when the player can't afford it, the script shows "not enough gold tags" and then continues to the target prompt anyway, so the cost can drive gold tags negative. See §14.

---

## 11. Pale Horse Cafe — chat (`commands_bar.cpp`)

The client polls every 2,000 ms (`i_chat_speed`). Commands:

| Command | Effect |
|---|---|
| `/?` | Help |
| `/who` | Who is in the cafe |
| `/all` | Everyone online, with location and last-activity time |
| `/info` | Own turns, remaining visits, today's and total BP, tags |
| `/give name wood\|silver\|gold` | Give one tag to a player in the cafe. The recipient may receive at most `tags_recievable_per_day` (default **1**) per day; 0 disables giving |
| `/me action` | Emote |
| `/yell text` | Broadcast to everyone online, not just the cafe |
| `/tv on\|off` | Global TV toggle, which affects every cafe patron's TV feed |

The swear filter applies. Several separate lines can be sent at once, joined with `|`. Leaving the cafe broadcasts "X steps outside."

The **TV** (`broadcast_tv`) carries cafe-only news flashes: big sales, angry customers, hospital trips, Yang's commercials and fires.

---

## 12. Communication, news and daily maintenance

### 12.1 Newspaper (`commands_news.cpp`)

The paper has these parts:
- **Front page**: today's items, plus "top seller today" (highest today's BP) and "top seller yesterday".
- **Crime section**.
- **Yesterday's paper**.
- **Old Papers**: any past day, from the library.
- **Announcements**: a player writes a note that is published on the front page as "X of P makes an announcement". `[url]` becomes a clickable link, which is an XSS risk in the original (see `ORIGINAL_ANALYSIS.MD`).

During tournaments the front page also counts down ("Only N days left…").

### 12.2 Mail

Players find a recipient by partial name search (`getname`/`getnext`) and send a letter. It arrives as a high-priority queued message with a **Reply** button, and the reply quotes the original with `>` markers. The cafe tells recipients "You have mail waiting for you at your parlor."

### 12.3 Message queue (`message_que.cpp`, `broadcast.cpp`)

Each player has an ordered queue of packets: text, variable changes (luck, BP or turns), pictures, buttons, log or news entries, and chat. The main screen drains the queue in order, pausing at "command" packets (such as a Continue button), so each event plays out as its own scene.

- **High-importance** packets are saved to disk while the player is offline and delivered at the next logon. **Normal** packets (chat, broadcasts) are dropped when the player is offline.
- Packets may **expire** after a given game day.
- BP and luck changes are applied **when the message is delivered**, not when it is sent. Offline players get their rewards on their next logon.

### 12.4 Daily maintenance (`maint.cpp`; runs at server-local midnight or on catch-up)

1. If a tournament is active and `game_age == tourn_days + 1`, **reset the game** and stop here.
2. **Top seller of the day** (highest today's BP among players who logged on today): store it as "yesterday's top", and queue **+bonus_luck (25) and +bonus_bp (20)** for that player, unless the tournament ends tomorrow.
3. **Top three parlors by total BP:** queue 100%, 50% and 25% of the luck and BP bonuses, skipped when the tournament ends tomorrow.
4. `game_age++`.
5. For each active player: reset today's BP, Yang's deliveries and tags received; if the tournament ends today, max out Yang's deliveries.
   - **Deactivate** players who haven't logged on in more than `inactive_days` (15): "closes shop and leaves town".
   - Clear police protection for players absent more than one day.
   - If `maint_delete` is on, **deactivate offline players with 0 total BP**.
   - Run `maint_player.c`.
6. **Daily news blurb** from `news_blurbs.txt`, using a bracket keyed by *game day*. A blurb may also `give_random` a reward to one random player, expiring after one day, and add a log line. On the final tournament day, the winner and the "GIANT METEOR" story run instead, and the winner goes into `deeds.txt`.
7. Save, append to the daily stats log, run `maint.c`, and force clients to reconnect.

### 12.5 Tournament mode

When on, the game lasts `tourn_days` (default 30). Day `tourn_days + 1` is a frozen "results" day: no turns and no visits, the winner is announced, and new sign-ups are refused. The game resets at the next maintenance. Otherwise the game runs as a "No Reset Mode" server indefinitely.

### 12.6 Rankings

Players are ranked by **total BP**, descending, with display name, sex, parlor, BP and an online status ("on now", "in cafe" or "Protected"). The original also wrote a public `rankings.htm` every 15 minutes for the server website.

---

## 13. Text tables (content, all admin-editable in the original)

| File | Used for |
|---|---|
| `events.txt` | Special events (§4.1), BP-bracketed |
| `risks.txt` | Risk events (§4.2) |
| `soft_sell.txt` | Soft-sell items: article, name, price |
| `hard_sell.txt` | Ordered upgrades past the gold casket |
| `news_blurbs.txt` | Daily news, bracketed by game day, with optional random-player reward |
| `no_customers.txt` | No-customer messages (branch disabled) |
| `yangs.txt` / `yangs_nice.txt` | Fortune cookies |
| `ratings.txt` | 100 parlor "rating" lines, indexed by rank percentile (`100 − int(rank_index / players * 100)`) |
| `karma.txt` | 100 karma lines; not displayed in the shipped game |
| `swear_words.txt` | `addword|bad|good` replacements |
| `ban.txt` | `ban|ip-prefix|comment` |

The stats screen (`stats.c`) shows rank, the rating text, tags, hearse, psych, strength, HP and the security items owned, and offers **Change Name** (`command_options.cpp`):
- Cost: `name_change_cost` gold tags, default 1; 0 disables it.
- The new name must be 3–20 characters and unique.
- The change is announced in the news.

---

## 14. Intentional deviations

All of the deviations below are adopted. D8 and D10 are admin settings. `parlors.disconnectLosesBattle` defaults to the original behavior. `server.onePlayerPerIp` defaults to **off**, because carrier and mobile networks share addresses and would block innocent players. New deviations must be added to this table, with the reason, before they are implemented.

| # | Original behavior | Proposed modern behavior | Reason |
|---|---|---|---|
| D1 | Sessions identified by **IP address**, so two players behind one NAT collide | Authenticated session tokens | Correctness and security; the original's design was a product of its era |
| D2 | Plaintext passwords | Argon2id hashes | Security baseline |
| D3 | Announcement `[url]` builds a raw `<a>`, and chat accepts raw markup | All player text is plain text: color codes are stripped, and `[url]` is shown as typed, not as a link | XSS |
| D4 | Arson can be bought without enough gold, driving tags negative | Stop after "not enough gold tags" | Clear script bug |
| D5 | `yangs_food` arrays are indexed out of bounds (`[3]` on size 3) | Correct table | Memory bug; costs and effects as shown in the menu |
| ~~D6~~ | ~~PSY level message shows `psych+1`~~ | **Withdrawn:** the stats screen also shows `Level psych+1`, so levels are simply 1-based throughout. Kept as original | Not a bug |
| D7 | `get_karma_string` indexes `[karma]` instead of `[karma−1]` | Moot; karma isn't shown | Note only |
| D8 | "One player per IP per day" uses only the last two IPs per account | Keep as an opt-in admin setting; document its NAT and mobile caveats | Modern carrier NAT makes it misfire |
| D9 | Paths such as `flash/ring/ring.swf` vs the folder `Ring/` | Normalized asset IDs | Linux is case-sensitive |
| D10 | Disconnecting mid-battle abandons the fight with no penalty (the penalty code is commented out) | Setting `parlors.disconnectLosesBattle`, **default off** (the original behavior); turning it on enables Seth's disabled "lose the fight" rule | Keeps the shipped behavior while letting operators choose Seth's stricter rule |
| D11 | Sign-up refusal on day 0 and on the post-tournament day is enforced only by the client | Enforce on the server | A modified client could bypass it |
| D12 | New players never see "Welcome to Funeral Quest": the original checked "first logon ever" *after* stamping today's date, so it always said "Welcome back" | Check before stamping, so brand-new players get the welcome | The welcome text exists and was evidently intended; display only |
| D14 | Gaps in `ratings.txt` showed "(No text for this rating.  Email Seth some ideas!)" on the stats screen | Use the nearest lower rating line | The message addressed the original author, not the server's operator |
| D13 | Logon passwords were 1–20 characters, compared in plaintext | 8–128 characters, Argon2id; wrong names and wrong passwords get the same message | Security baseline |
| D15 | No shortcut home: the player walked back through Leave → Town map → Funeral Home | The logo goes to the desk, but only from a screen that already offers a button to the desk or the town map, with no popup open and not inside a rival's parlor. Sales, fights and risks offer neither, so they can't be skipped | Convenience only: every screen it works from could reach the desk anyway with plain navigation clicks |
| D16 | Unlimited logon attempts | After `server.loginMaxFailures` wrong passwords (default 10) for one logon name, from any address, that name waits `server.loginPauseMinutes` (default 15). Unknown names are counted the same way. 0 turns it off. Admin usernames get the same pause | Security baseline: per-address rate limits alone don't stop guessing from many addresses |
