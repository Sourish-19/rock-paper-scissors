# Security audit: Rock Paper Scissors (pre-release)

Branch `security-hardening`. Batch A is done (see Progress); Batch B follows once Batch A rules are published and tested.
Threat model: a signed-in attacker with the Firebase JS SDK in a browser console, the public config, and no app.

## Project facts: corrections

| Stated | Actual |
|---|---|
| Older accounts may keep names up to 12 chars | The rules allow up to **20** characters in a room's player name (`firestore.rules:28`) and in the profile (`:251`). |
| The Firebase API key is public and restricted | There are **two** client keys. The web key is in `src/lib/firebase.ts:9`. A separate **Android key** has been in `google-services.json` since commit 4f9d798. The Android key should be restricted to the Android app (package + SHA-1) in the Cloud console. |
| Spark plan, no TTL | Correct. But three places still claim rooms "expire through TTL": `src/ui/online.ts:80`, the comment at `firestore.rules:206`, and the privacy policy. Abandoned rooms are never deleted. |
| Step 3: set up the emulator and `npm run test:rules` | **Already exists.** `scripts/firestore_rules_test.mjs`, `firebase.json` and `@firebase/rules-unit-testing` are in place. The baseline is **84/84 passing**. The suite has no `usernames/` tests. It also needs `JAVA_HOME` set to `C:\Users\Sourish\.jdks\jdk-21.0.12.1+1`, because Java 8 is first on the PATH. |
| Release EAS profile | There is no `production` profile. `preview` builds the release APK (no dev client). A Play `.aab` profile doesn't exist yet. |

Everything else checks out: Expo SDK 57, Firebase JS SDK 12.19 (not RNFirebase), Google sign-in (native on Android, popup on web), the collections `rooms/`, `usernames/` and `profiles/{uid}`, and 3–6 character names.

## Progress

### Batch A: install-safe (done on `security-hardening`, rules not yet published)

Rules tests: **138/138 passing** (`npm run test:rules`; it finds JDK 21 by itself now). Every rule change has an allowed test and an attack test.

| # | Status | Commit | What changed |
|---|---|---|---|
| — | Done | f5c1f08 | `npm run test:rules` runs without manual `JAVA_HOME` |
| 2b | **Fixed** | 1c1ed7c | `usernames`: public get, `list: if false`. The first `usernames/` tests (14). |
| 3 | **Fixed** | 52acdee | Room reads: missing doc, a player, or a live waiting room only. The lobby maps the refused read to a message. |
| 6 | **Fixed (part)** | f7120bc | `createdAt` must be an int. `usernames` docs must be exactly `{uid, name}`, with name = doc ID. *Crowns cap and the name check in room players move to Batch B (#12, #13).* |
| 9 | **Fixed** | 76817f0 | Expired rooms are dead in the rules (no outside read, join, start or play; leaving and delete still allowed). A rematch renews `expireAt`. The TTL comments are corrected. |
| 11 | **Fixed** | 0d936d9 | Commit timeout: 30 s after a server-stamped commit, if the opponent hasn't committed. Claimed automatically. A disconnect still credits no win. |
| 14 | **Fixed (as decided)** | f72de2a | Codes stay 6 digits, now from `expo-crypto` (uniform). Creation retries past live, seated and expired rooms (tested). No UI change. |
| 17 | **Fixed** | d6db47f | Not on the Batch A list, but client-only and install-safe. The last 5 room codes per account are kept on the phone. Account deletion deletes or leaves them. No list rule. |
| 19 | **Fixed** | c29ea64 | Log out drops the account's saved profile copy, move secrets and remembered room codes. |
| 22 | **Fixed** | 1602935 | `.gitignore`: `.env*`, keystores, `apk`/`aab`/`ipa`, admin credentials |
| 24 | **Fixed** | 455104a | `returnTo` allowlist. The multiplayer `roomId` must match the code format. Identity comes from Auth, not the URL. |
| 26 | **Fixed (non-breaking)** | 2f15997 | `cross-spawn` and `websocket-driver` patch bumps (critical → gone; 14 → 12 advisories). `npm audit fix` was rejected because it nested Expo SDK 58 packages. |
| 27 | **Fixed** | 1fc536f | Policy: Google on Android too; honest room retention; Google re-auth for delete. 13+. |

**Effect on installed test builds once Batch A rules are published.** None of these break play:
- An old build trying to join a *full* room shows Firebase's raw "Missing or insufficient permissions" text instead of "ROOM IS FULL".
- An old build that happens to pick a code belonging to someone else's seated or expired room gets an "oops" screen on create. That's about a 1-in-a-million chance per code; new builds retry.
- Old builds don't renew `expireAt` on rematch, so their sessions end 24 h after the room was created.
- Old builds can't claim the commit timeout, but can still have it claimed against them.

### #13 measurement: fastest legitimate streak increment

A solo best-of-3 win needs at least 2 rounds. Each round has fixed timers the player can't skip: count 3 × 600 ms, SHOOT 900 ms, reveal 650 ms, result 1,500 ms, so **4,850 ms per round**. Measured in the browser, tapping the instant the buttons allow it: **9,858 ms** from the first tap to the victory screen, where the streak goes up. Starting the next match adds taps on top. Online wins also add to the streak, but their rounds use the same timers plus network time, so they're never faster.
**Proposed cooldown: 8 s** between profile streak increments. That's about 1.9 s below the legitimate minimum, which leaves room for the 1 s profile-sync debounce and network jitter.

### Batch B: two-phase (published and tested, 5 Dec 2026)

**Published, together with the logic-review fixes, including "a host can't delete a live match".** Rules tests: **184/184**. The logic review's 23 findings are fixed in commits 261060b–35122af.

Batch A is published and tested (5 Dec 2026). Rules tests: **177/177**. The Batch B client was also checked on the emulator against the **published Batch A rules**: sign-up, rename, streak step and the room-create fallback all work, so phones can take the client first.

| # | Status | Commit | Rule half | Client half |
|---|---|---|---|---|
| 12 | **Fixed** | 1bc4f0e | A room player's name must be a `usernames` doc owned by that player. Older names up to 12 characters still count. | Every account gets a reserved name at sign-in, session restore and before a room. Google sign-ins get one made from their name, so opponents no longer see real names. |
| 13 | **Fixed** | a6c96d4 | Profile streak: stay, reset, or +1 at least 8 s after the previous write; cap 999; a new profile starts at 0–1. Room crowns ≤ saved streak + 1. | Streak capped at 999. Profile sync steps +1 every 8.5 s and retries. Crowns use min(streak, saved + 1). |
| 7 | **Fixed** | b242004 | A `usernames` doc needs the caller's profile to name it; the profile must name an owned name; a rename must release the old one | (with #12) one transaction writes the name and the profile |
| 15 | **Fixed** | 857be1c | A new room stamps `limits/{uid}.lastRoomAt`; the previous stamp must be more than 10 s old; the stamp can only be deleted after the cooldown | Waits out the cooldown, stamps in the room's transaction, falls back while the old rules refuse the stamp, deletes the stamp on account deletion |

**What breaks for builds without the Batch B client once these rules are published:**
- room creation (no cooldown stamp);
- profile sync for accounts whose name isn't reserved;
- Google accounts in online rooms.

So publish only after both phones have reloaded the new client.

**Still forgeable:**
- A script can add +1 to its streak every 8 s without playing; solo wins can't be proven without a server.
- Many accounts bypass any per-account cooldown. Only App Check stops scripts.

### Needs your decision or a paid plan

- ~~**#16:** your Firebase Auth console checklist.~~ **Done (5 Dec 2026):** only Email/Password and Google are enabled, no email-link sign-in, unused authorized domains removed, email enumeration protection on, password minimum 8. The app now checks 8+ characters at sign-up and handles the policy's error code (0344a7d). **Still to do at the web release:** add the itch.io frame domain to Authorized domains, and test the Google popup inside the itch.io iframe.
- **#20:** App Check. Not for the itch.io release. For Play: native Play Integrity bridged into the JS SDK, which retires the sideloaded APK.
- ~~**#21:** restrict the Android API key (in `google-services.json`) to the app's package and SHA-1 in the Cloud console.~~ **Done (5 Dec 2026).** When the app goes on Play, add the Play App Signing SHA-1 to this key and to the Firebase Android app.
- **#23:** a `production` EAS profile (`.aab`) before Play.
- **#26:** the remaining 12 advisories wait for the next Expo SDK (expo-router 58), plus firebase's Node-only gRPC.
- **Paid plan (Blaze):** a TTL policy to actually delete expired rooms, or Cloud Functions for server-verified streaks. Neither is required.

## Findings (at audit time)

Status: **OK** · **Weak** · **Missing** · **N/A**. 🔴 marks a fix whose rule change would affect builds already installed on test phones (details in "Install-base impact" below).

### P0: Firestore rules

| # | Check | Status | Evidence | Risk if exploited | Proposed fix |
|---|---|---|---|---|---|
| 1 | Default deny, no `if true` writes | **OK** | Unmatched paths are denied by default. The only `if true` is `usernames` read (`:237`). | None | Keep as is |
| 2a | Rooms can't be listed | **OK** | `allow list: if false` (`:213`) | None | Keep as is |
| 2b | Usernames can't be listed | **Missing** | `allow read: if true` (`:237`) covers **list** as well as get | Anyone can dump every username → uid pair in one query (a player directory, a target list for harassment or squatting) | Split into `allow get: if true; allow list: if false;`. The client only ever calls `getDoc`. |
| 3 | Outsiders can't read a seated room | **Weak** | `allow get: if signedIn()` (`:212`) for any status | Anyone who knows or guesses a code can read live matches: both uids, names, streaks, presence, and moves after reveal | `allow get: if signedIn() && (resource == null \|\| isPlayer() \|\| resource.data.status == 'waiting')`. `resource == null` keeps "ROOM NOT FOUND" working. |
| 4 | Every room write is a valid transition | **OK** | `route()` (`:217-227`) sends each write to one transition. Each transition pins `changed().hasOnly(...)`, the caller's seat and the status. `roomId`, `creator` and `maxRounds` can't change after create. | — | Keep. Add tests for writes to the other seat or to `maxRounds` / `creator`. |
| 5 | Commit-reveal is sound | **OK** | A commit can't be overwritten (`:48`). A reveal needs both commits (`:57`) and must hash to its commit (`:62`). The result is derived from both reveals (`:82-86`), and scores and status follow from it (`:70-80`). | — | Keep. Add tests for a mismatched reveal and an early reveal (some exist). |
| 6 | Field whitelisting, types, ranges | **Weak** | Room create whitelists keys (`:200`), but `createdAt` has no type check (`:201`). Player objects: `crowns` has no maximum (`:29`), and `username` is any 1–20 characters (`:28`). `usernames` create doesn't whitelist keys (`:238-240`). | Junk or huge values in rooms. Arbitrary extra fields up to the 1 MB doc limit on **publicly readable** `usernames` docs (free hosting for abusive content). | Check `createdAt` type and range. Cap `crowns`. Require the username pattern. `usernames` create: `keys().hasOnly(['uid','name'])` and `name.lower() == docId`. |
| 7 | Usernames: free, valid, owned, one per user, owner-only delete | **Weak** | "Free": OK, since `create` fails on an existing doc and there's no update rule. Owned and valid: OK (`:239-240`). Owner-only delete: OK (`:241-242`). **One per user: missing.** | A script can claim thousands of names (squatting). The only limit is the daily write quota. | Tie the name to `profiles/{uid}`. A `usernames` create must be in the same batch as a profile write whose `username` matches (`getAfter`). A profile username change must release the old doc (`!existsAfter(old)`). 🔴 Needs a client change (batching), so it ships in two phases. |
| 8 | Profile: owner-only, whitelisted, sane ranges | **Weak** | Owner-only read and write, whitelisted keys, avatar enum, server time (`:246-255`) are all OK. But `winStreak` has no maximum or step limit, and `username` is free text. | Fake streaks (see #13). The profile name is only ever shown to the owner. | Add bounds from #13. Check the profile username against the caller's `usernames` doc. |
| 9 | Timestamps in a window; expired rooms are dead | **Weak** | `expireAt` is limited to request.time + 2 days on create (`:208`), which is OK. **But nothing checks it afterwards.** Rules never compare `expireAt` on get or update, the client ignores it, and Spark has no TTL. | Abandoned rooms live forever. An old waiting room can still be found and joined. | Refuse get, join and moves when `request.time > resource.data.expireAt`, and let any player delete an expired room. The client treats an expired room as "not found". |

### P0: Cheating and abuse

| # | Check | Status | Evidence | Risk if exploited | Proposed fix |
|---|---|---|---|---|---|
| 10 | Commit secret from a CSPRNG, ≥128 bits | **OK** | `Crypto.getRandomBytes(16)` from expo-crypto, so 128 bits (`src/ui/moveSecret.ts:15`). The rules require 32–64 hex characters (`:60`). | — | Keep as is |
| 11 | Stalling can't freeze a match | **Weak** | Refusing to reveal: OK. The honest player claims the round after 20 s (`:89-97`). Going silent: OK. Presence goes stale at 15 s, and the match ends 30 s later (`:105-131`). **Refusing to commit while staying online has no limit.** Also, when a disconnect ends the match, nobody is credited with the win. | A losing player can keep their app open and never pick a move. The opponent's only way out is to quit, which credits nobody. | Add a "commit timeout" forfeit: if I committed more than 30 s ago (a new `*CommittedAt == request.time` field) and the other player hasn't, I can settle the round as mine. Optionally credit the win to the remaining player on a disconnect end. |
| 12 | Forged display name can't reach a room | **Missing** | The room player's name comes from `auth.currentUser.displayName` (`src/ui/OnlineLobbyScreen.tsx:38`), which anyone can set with `updateProfile`. The rules only check its length (`:28`). | Offensive or impersonating names (anyone else's name) appear on the opponent's screen. | `validPlayer`: require `get(/usernames/$(p.username.lower())).data.uid == me()`. 🔴 Accounts with no `usernames` doc (old names that were never claimed) would be refused in rooms until they rename. |
| 13 | Win streak / crowns bounded | **Weak** | Both are client-reported and unbounded: room `crowns` (`:29`), profile `winStreak` (`:252`). | Anyone can display a streak of 2,147,483,647 to opponents. | **Tightest bound without a server:** the profile `winStreak` may only change by +1 or reset to 0, at most once every 20 s (a match can't be won faster), with a cap such as 9,999. Room `crowns` must be ≤ the caller's profile `winStreak` (via `get`). **Still forgeable:** a script can add +1 every 20 s, up to about 4,300 a day, without playing. Solo wins can never be proven. 🔴 Streaks already above the cap would stop syncing. |
| 14 | Room code enumeration | **Weak** | 6 digits from `Math.random` (`OnlineLobbyScreen.tsx:59`). Any signed-in user can get any code (`:212`). | Scanning for open rooms costs one read per guess. With #3 fixed, a scanner still finds and can **join** waiting rooms (gate-crashing a friend's lobby). Not on the scale of the daily quota (1M codes vs a 50k-read budget), but waiting rooms are findable. | **Recommended:** 8-character codes from a 31-letter alphabet without look-alikes (no 0/O/1/I/L), from `expo-crypto`. That's about 8.5 × 10¹¹ codes, so scanning is pointless. **UI impact:** the code input becomes alphanumeric with 8 boxes instead of a numeric 6-digit field, and the code text gets longer on the room screen, the invite share text and the share image. That's a visual change, so I won't make it without your OK. The rules would accept old 6-digit codes during the transition. *Cheaper alternative:* keep 6 digits, but let only the host's chosen joiner in, via a short-lived join token in the invite. |
| 15 | Quota exhaustion (Spark daily free quota) | **Missing** | No per-user limits anywhere. | A script creating rooms or reading codes in a loop can use up the free quota (20k writes / 50k reads a day) and take the game offline until reset. | **Rules can:** allow one open room per user (a `users/{uid}.openRoom` marker written in the same batch, checked with `getAfter`), and add a cooldown between room creates (a `lastRoomAt` field). **Rules can't:** stop reads (every get costs quota even when denied), stop attackers using many accounts, or stop auth spam. **Only App Check** (plus Auth's own abuse protections) stops scripts. See #20. 🔴 The marker fields need a client change. |

### P1: Auth and accounts

| # | Check | Status | Evidence | Risk if exploited | Proposed fix |
|---|---|---|---|---|---|
| 16 | Firebase Auth console settings | **To check (you)** | Console only | Account enumeration, abuse of unused providers, sign-in failing on itch.io | Click through **Authentication → Settings**: (1) **Email enumeration protection: ON**. (2) **Authorized domains:** keep `localhost` only if you need it; add the itch.io HTML5 hosts your page actually serves from (check the iframe `src`, typically `html.itch.zone` / `html-classic.itch.zone`); remove anything unused. (3) **Password policy:** on Spark you can set a minimum length and character rules; set at least 8 to match the app. (4) **Sign-in providers:** only Email/Password and Google enabled. (5) **User actions:** leave "Enable create (sign-up)" on and "Enable delete" on. ⚠️ Google popup sign-in inside itch.io's cross-site iframe may be blocked by browser storage partitioning. Test it; if it fails, the web build needs "open in new window" or email-only on web. |
| 17 | Account deletion removes everything | **Weak** | Auth user, profile and username are removed (`src/ui/MenuScreens.tsx:348-350`). **Rooms are not**: any room the user hosted or joined keeps their uid and name forever (no TTL). The privacy policy promises otherwise. | Orphaned personal data (uid, username) that contradicts the policy | Before `deleteUser`, delete rooms you host and leave or finish rooms you joined. To find them, allow `list` only for your own rooms (`where('creator.uid','==',me)`) or track the current room code locally. Expiring rooms (#9) cover the rest. |
| 18 | Re-auth before delete (email + Google) | **OK** | Email: `reauthenticateWithCredential` with the password (`MenuScreens.tsx:346`). Google: native credential or web popup (`src/lib/googleAuth.ts:56-59`). | — | Keep as is |
| 19 | Sign-out clears local state | **Weak** | `setUserSession(null)` resets the visible profile. But the persisted store keeps every past account's username and streak in `profiles` (`src/store/gameStore.ts:179`), and move secrets stay in AsyncStorage (`moveSecret.ts:11`). Nothing is shown to the next person, but it stays on the device. | Low: someone with device access could read previous players' names and streaks | Drop the account's entry from `profiles` on sign-out (the cloud profile restores it on next sign-in), and clear `rps-move:*` keys. |

### P1: App Check (research only)

| # | Check | Status | Evidence | Risk if exploited | Proposed fix |
|---|---|---|---|---|---|
| 20 | App Check workable? | **Missing (by design so far)** | Not configured | Without it, any script with the public config can call Firestore and Auth (#15). | See "App Check options" below. |

### P2: Build and repo hygiene

| # | Check | Status | Evidence | Risk if exploited | Proposed fix |
|---|---|---|---|---|---|
| 21 | No secrets in repo or history | **OK** | Scanned all 33 commits on all branches. Found **no** keystores, `.env` files, service-account JSON, private keys, EAS/Expo tokens or passwords. Only three Firebase client keys: the old `rock-paper-scissors-bolte` key (removed, alerts closed), the current web key, and the Android key in `google-services.json`. | — | Nothing to rotate. Restrict the Android key to the Android app (package `com.sou19.rockpaperscissors` + SHA-1) in Cloud console → Credentials. |
| 22 | `.gitignore` coverage | **Weak** | Covers `*.jks`, `*.p8`, `*.p12`, `*.key`, `*.pem` and `.env*.local`. **Misses** `.env` / `.env.*`, `*.keystore`, `*.apk` / `*.aab`, `credentials.json`, `*service-account*.json` and `*firebase-adminsdk*.json`. | An accidental commit of a signing key or admin credential | Add those patterns |
| 23 | Release profile isn't a dev client; no LAN URLs or logging | **OK** | `preview` has no `developmentClient` (`eas.json`). Emulator URLs only apply when `EXPO_PUBLIC_FIREBASE_EMULATOR` is set (`src/lib/firebase.ts:37-40`), which no EAS profile sets. **No** `console.*` calls in `src/` or `app/`. | — | Add a `production` profile (`.aab`) before Play. Optionally drop the unused `READ/WRITE_EXTERNAL_STORAGE` permissions in `app.json`. |
| 24 | Route params and deep links validated | **Weak** | `returnTo` goes straight into `router.replace` (`src/ui/FeedbackScreens.tsx:13`). The multiplayer screen trusts `roomId` / `myUid` from the URL (`src/ui/GameScreens.tsx:273`). Scheme `rockpaperscissors://` (`app.json:8`). | A crafted link can send the player to any route, or on web possibly to an external URL (open redirect / phishing). A forged `myUid` only confuses the client; the rules still authorize as the real user. | Allowlist `returnTo` (the six routes used). Validate `roomId` against the code format, and ignore `myUid` in favor of `auth.currentUser.uid`. |
| 25 | No `dangerouslySetInnerHTML` / `eval` | **OK** | None in `src/` or `app/` | — | Keep as is |
| 26 | npm audit | **Weak (expected)** | 14 advisories: 1 critical, 9 high, 4 moderate. See "npm audit" below. | Mostly dev tooling. One runtime path. | Don't upgrade majors yet. See the table. |
| 27 | Privacy policy matches reality; children | **Weak** | `docs/privacy-policy.html` says Google sign-in is "web version" only, but it's native on Android too. It says "rooms deleted when both players leave", but abandoned rooms persist. It says "confirm with your password", but Google users confirm with Google. The "not directed at children under 13" statement is there. | Policy inaccuracy is a store-review and GDPR risk. **COPPA / Play Families:** a cartoon pixel-art RPS game is likely to appeal to children, so Play may treat it as "appeals to kids" whatever the policy says. | Fix the three statements. Before Play, decide your target age group in the Play Console. If under-13s are included, Families policy applies (no Google sign-in for kids, a neutral age screen, and so on). Safest is an **age gate** at sign-up, with the 13+ audience declared. |

### N/A by design

| # | Item | Why |
|---|---|---|
| — | In-app purchases | None in the app |
| — | Chat | No free-text messaging between players. Only usernames, covered by #12. |
| — | File uploads | No Firebase Storage. Share images stay on the device or go to the app the player picks. |
| — | SQL | Firestore only |
| — | Cookies / CSRF | No custom backend. Firebase Auth uses ID tokens, not ambient cookies. |
| — | Custom WebSocket server | None. Firestore's own channel only. |

## App Check options (#20)

App Check enforcement applies to **every client of a service**. Once Firestore enforcement is on, any client that can't produce a valid token is refused.

| Option | Works for | Trade-offs |
|---|---|---|
| **A. reCAPTCHA Enterprise (JS SDK)** on web | Web build on itch.io | Works in iframes. Register the itch.io HTML5 hosts on the key. Free tier is 10k assessments a month. **Doesn't run inside React Native**, so it gives the APK nothing. |
| **B. Native Play Integrity via `@react-native-firebase/app-check`, bridged into the JS SDK with `CustomProvider`** (`getToken` calls the native module) | Play Store build | Keeps the current Firebase JS SDK; only adds the native App Check module and a dev build. **Sideloaded APKs fail Play Integrity** ("app not recognized"), so enforcement kills the itch.io APK. |
| **C. Full migration to RNFirebase** | Play Store build | The same Play Integrity coverage as B, but rewrites auth and Firestore code. Not worth it just for App Check. |
| **D. CustomProvider backed by your own token server** | Anything | Needs a server (Cloud Functions → Blaze plan). Out of scope. |
| **E. Debug tokens** | Test devices only | Never for release |

**Recommendation**
- **(a) itch.io release (web + sideloaded APK): don't enforce.** Optionally register A for the web build in **monitor-only** mode to see unverified traffic. Rely on the rules hardening (#2–#15) and the Spark hard cap; the worst case is an outage until the daily reset, not a bill.
- **(b) Play release:** add B and A. Watch the metrics for a week, then enforce Firestore. At that point, **retire the sideloaded APK** (point itch.io to the Play listing) or accept that it stops working. Enforce Auth too once the metrics look clean.

## npm audit (#26)

| Package (severity) | Pulled in by | Ships at runtime? | Action |
|---|---|---|---|
| `cross-spawn` (critical) | eslint, @expo/cli, @expo/image-utils | **No**, dev and build tooling on Windows only | `npm audit fix` (non-breaking) |
| `websocket-driver` (high) | dev server tooling | **No** | `npm audit fix` (non-breaking) |
| `@grpc/grpc-js` → `@firebase/firestore` → `firebase` (high) | firebase | **No.** gRPC is only used by Firestore's Node build (the emulator tests). React Native and web use WebChannel. | Wait for the next SDK. Audit's suggested "fix" is a *downgrade* to firebase@9, which you shouldn't take. |
| `@firebase/rules-unit-testing` (high, via firebase) | devDependency | **No** | Same as above |
| `decode-uri-component` → `query-string` → `expo-router` (high) | expo-router | **Yes**, it parses route URLs. Impact: a malformed deep link can hang the app (client-side DoS only). | Fixed in expo-router 58 (the next Expo SDK). Validating params (#24) reduces exposure until then. |
| 4 moderate | — | — | Covered by the next SDK upgrade |

## Install-base impact 🔴 (builds already on test phones)

| Fix | Effect on installed builds | How to avoid breaking them |
|---|---|---|
| #3 outsider `get` limited to waiting rooms | Safe. Joining a full room shows a generic error instead of "ROOM IS FULL". | — |
| #2b usernames no `list`, #6 key whitelist | Safe. The client never lists and writes exactly `{uid, name}`. | — |
| #9 expired rooms dead, #11 commit timeout | Safe, both additive | — |
| #12 room name must match your `usernames` doc | **Breaks room create and join for accounts whose display name has no `usernames` doc** (old names that were never reserved) | Ship a build that claims or forces a rename at sign-in, then publish the rule |
| #13 streak +1 / reset / cooldown / cap; crowns ≤ profile | Profile sync stops for any account above the cap. A room created in the 1 s before the profile sync could be refused. | Allow crowns ≤ profile + 1, and pick a cap above any real streak |
| #7 one username per user (profile link), #15 one open room / cooldown | **Breaks sign-up, rename and room create** on old builds (they don't write the linked docs) | Two phases: ship a client that writes them, wait until test phones update, then publish the rule |
| #14 longer room codes | Old builds can't type a new code, and new builds can't type an old code, unless the rules accept both | Rules accept both formats during the transition |

## Proposed fix order (after your approval)

**P0 (rules first, each with emulator tests for the allowed case and the attack):**
#2b → #3 → #6 → #9 → #11 → #12 (two-phase) → #13 → #7 (two-phase) → #15 (two-phase) → #14 (needs your UI decision)

**P1:** #17 room cleanup on delete → #19 sign-out cleanup → #16 (your console checklist) → #20 (no code)

**P2:** #22 → #24 → #27 policy text → #26 `npm audit fix` (non-breaking only) → #23 `production` profile

**Decisions needed from you:**
- **#14:** longer room codes (changes the code input and room screen) or the join-token alternative.
- **#13:** the streak cap value.
- **#27:** target age group, and whether to add an age gate.
- **Two-phase fixes (#7, #12, #15):** okay to ship the client half first and the rule later?
