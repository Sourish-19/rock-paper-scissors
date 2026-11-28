# Game-flow audit — 23 October 2026

Continues the audit Codex started ("Is the game flow good or are we missing something?"). It is based on reading the current working tree (uncommitted changes included) and on the tests listed in §13. Nothing was committed, pulled, reset or pushed.

## 1. Executive summary

**Verdict:** the game is ready for **friends-and-family testing**. It is **not yet ready for a public store release**.

**What works:**
- The core loop is complete and consistent: onboarding → auth → avatar → home → solo or online → result → share / rematch / home.
- Solo play passed four automated full-match runs.
- Multiplayer has a solid design:
  - Moves are submitted through transactions.
  - Rounds are settled idempotently.
  - Disconnects are decided from server timestamps, with a 30-second reconnect window.
- TypeScript and lint are clean.

**Bugs fixed during this audit:**
- **High:** accepting a rematch after the requester had gone home started a "ghost" match. The accepting player then sat in a match against nobody until the disconnect timeout, about 45 seconds.
- **Medium:** a host leaving the result screen before the room loaded could flag the wrong seat as exited.
- **Medium:** START MATCH could start a one-player match if the guest left at the same moment.

**What blocks a public release:**
1. **Firestore rules trust the clients** (§7).
   - Any signed-in user can read every room.
   - The opponent's move is readable before you choose yours.
   - Either player can rewrite scores.
2. **No in-app account deletion.** Both the App Store and Google Play require it for apps that create accounts.
3. **App identity is still the template's.** The app is named `temp_project`, the scheme is `tempproject`, and there is no iOS bundle ID.
4. **The Android manifest asks for unneeded permissions,** including microphone and legacy storage.

**One game-rule decision is needed from you:** drawn rounds use up a round (§4.1).

## 2. Current game flow

```
App start (app/index.tsx: waits for the persisted store and the Firebase auth state)
 ├─ signed in ───────────────────────────────────────────────► HOME
 ├─ signed out, onboarding seen ─► LOGIN
 └─ first launch ─► LOADING (2.4 s) ─► ONBOARDING (3 slides) ─► LOGIN

LOGIN ⇄ SIGNUP ── sign up ─► "account created" ─► GENDER ─► HOME
LOGIN ── sign in ─► HOME                (Google: web popup only; mobile postponed)
LOGIN ── forgot password ─► reset email dialog

HOME
 ├─ SETTINGS ── rename (unique) / gender / sound / music ── LOG OUT ─► confirm ─► LOGIN
 ├─ SOLO CHALLENGE ─► MODE (Bo3/Bo5) ─► GAME ─► VICTORY | DEFEAT | DRAW
 │                                      │         ├─ SHARE ─► share sheet (PNG)
 │                                      │         └─ NEXT ─► REMATCH (new game) | HOME
 │                                      └─ pause ─► resume | restart | sound | quit ─► HOME
 └─ ONLINE DUEL ─► LOBBY (redirects to LOGIN if signed out)
      ├─ CREATE ROOM ─► MODE (host only) ─► room code ─(guest joins)─► READY ─ START ─┐
      └─ JOIN ROOM ─► 6-digit code ─► READY (waits for host) ───────────────────────┤
                                                                                    ▼
                    ONLINE GAME ─► ONLINE RESULT ─► rematch request ⇄ accept/deny ─► ONLINE GAME
                      │  reconnecting / disconnected (30 s) / match ended ─► HOME
                      └─ pause ─► back to match | new duel | quit ─► HOME
```

## 3. Working features (verified in code, plus tests where noted)

**First launch:**
- The loading → onboarding → login order is correct, and onboarding is shown only once.
- Signed-in users go straight to Home.

**Auth persistence:**
- On native, sessions are kept in AsyncStorage (`initializeAuth` + `getReactNativePersistence`, [src/lib/firebase.ts](src/lib/firebase.ts)).
- On web, Firebase's default persistence is used.

**Per-account profile:**
- [setUserSession](src/store/gameStore.ts) saves the outgoing account's profile and streak, then restores the incoming account's.
- A new account starts as `PLAYER` with a streak of 0, so switching accounts does not leak streaks.

**Usernames:**
- Names are reserved in a transaction at sign-up and on rename.
- If the reservation loses a race, the half-created account is deleted.
- Accounts made before reservations existed claim their name on sign-in.

**Solo play (four full matches in the browser, Bo3 ×3 and Bo5 ×1):**
- Countdown, reveal, scoring, end of match and the right outcome route all worked.
- Streak: +1 on a win, reset on a loss, unchanged on a draw.
- Rematch reopens a fresh game.
- Pause → Quit returns Home.

**Online play:**
- Room codes are unique among existing rooms, checked in a transaction.
- Joining checks capacity and status inside a transaction.
- Joiners never see the mode screen.
- Moves are accepted once per round per player.
- Either client can settle a round, and doing it twice is harmless.
- Streak updates are de-duplicated per `roomId`+`matchId`.
- Rematch request, accept and deny work.
- Quitting mid-match shows the other player "friend left".

**Connection handling ([useRoomConnection.ts](src/ui/useRoomConnection.ts), [connectionPolicy.ts](src/ui/connectionPolicy.ts)):**
- A heartbeat is sent every 5 s; a player counts as stale after 15 s; the reconnect window is 30 s.
- Backgrounding the app is reported as inactive.
- On returning to the app, the player sees the reconnecting screen until the server acknowledges them.

**Android hardware back:**
- It is handled per focused screen ([useAndroidBack.ts](src/ui/useAndroidBack.ts)).
- In the lobby, back leaves the room.
- In a game, it opens the quit confirmation.
- On a result screen, it closes the share sheet first.

**Direct links:**
- `/game/multiplayer`, `/game/online-result` and `/share` without state each show a safe message instead of crashing (tested).

**Sharing:** see §10.

## 4. Confirmed bugs

### Fixed in this audit

| # | Severity | Bug | Root cause | Fix |
|---|---|---|---|---|
| F1 | High | Player A requests a rematch and then taps HOME. Player B still sees the request and can ACCEPT it. B is put into a new match against nobody and waits about 45 s for the disconnect timeout. | `acceptRematch` reset `exits` without checking them, and the result screen showed the request regardless of `exits`. | `acceptRematch` refuses once either player has exited ([online.ts:39](src/ui/online.ts#L39)). The request dialog is hidden and **YOUR FRIEND HAS LEFT** is shown instead ([ResultScreens.tsx:173](src/ui/ResultScreens.tsx#L173)). |
| F2 | Medium | Leaving the online result screen before the room snapshot arrived always set `joinerExited`, even for the host. | The seat was guessed from the not-yet-loaded `room` state. | `leaveFinishedRoom` reads the room inside a transaction to find the correct seat. If a rematch was accepted at that same moment, it ends that match as "left" ([online.ts:65](src/ui/online.ts#L65)). |
| F3 | Medium | If the guest pressed LEAVE ROOM just as the host pressed START MATCH, the host entered a match with no opponent. | START used a blind `updateDoc({status:'playing'})`. | `startRoomMatch` starts only if the caller is the host, the room is `ready` and a guest is seated. Otherwise the host sees **YOUR FRIEND LEFT THE ROOM** ([online.ts:53](src/ui/online.ts#L53), [OnlineLobbyScreen.tsx:132](src/ui/OnlineLobbyScreen.tsx#L132)). |

### 4.1 Game-rule decision needed (not changed)

Drawn rounds count towards the round limit, both in solo ([GameScreens.tsx:166](src/ui/GameScreens.tsx#L166)) and online ([online.ts:34](src/ui/online.ts#L34)). The two modes are consistent with each other.

The browser runs confirmed the effect:
- A Bo3 ended **0:0 → DRAW**, after three drawn rounds.
- A Bo5 ended **1:1 → DRAW**.

Against a random opponent, about **26%** of Bo3 matches end in a draw. Draw rounds also leave a pip empty.

The options:

| Option | Effect | Trade-off |
|---|---|---|
| A. Keep (current) | Match length is bounded and predictable. | Many matches end in draws, and draws don't build streaks. |
| B. Draws are replayed (don't count as a round) | Every match ends with a winner, which is the classic "best of N". | Matches can run longer. The pip column needs no change. |
| C. Keep, plus a sudden-death round when tied at the end | Always a winner, with bounded length plus one round. | Needs a small "SUDDEN DEATH" state, which has no artwork yet. |

**Recommendation:** B.

**Decision (owner, 23 Oct 2026): B — implemented.**
- Drawn rounds are replayed in solo ([GameScreens.tsx](src/ui/GameScreens.tsx)) and online (`settleOnlineRound` in [online.ts](src/ui/online.ts)).
- A match ends only when someone reaches the majority (2 of 3, 3 of 5).
- Pips count decided rounds only, so a draw no longer leaves an empty pip.

## 5. Missing functionality

| Severity | Item | Notes |
|---|---|---|
| High (store blocker) | **Account deletion** | Required by App Store guideline 5.1.1(v) and by Google Play's account-deletion policy. It needs a Settings entry, re-authentication, releasing the username, and deleting the Firebase user. |
| Medium | **Profiles live only on the device** | Gender and win streak are stored in AsyncStorage per uid. Reinstalling the app or signing in on a second phone shows MALE with a streak of 0. Only the username lives in Firebase (`displayName`). Fix: a `users/{uid}` document. |
| Medium | **No cleanup of abandoned rooms** | Rooms are deleted only when the host taps Back in the lobby. Finished rooms stay forever. If the app is killed in a waiting room, the room stays joinable: a guest can join it and wait forever (LEAVE ROOM still works). Fix: a Firestore TTL policy, which needs a `Timestamp` field because `createdAt` is a number today, or a scheduled function. |
| Low | Lobby presence | The waiting/ready lobby has no heartbeat, so a host who lost connection still looks present to the guest. |
| Low | Leaving mid-match gives the remaining player no win | This is a design choice. The remaining player's streak is unchanged. |
| Postponed | Native Google sign-in | Deliberately postponed. Mobile shows "USE EMAIL SIGN IN ON THIS DEVICE." It will need an OAuth client, the SHA-1/SHA-256 fingerprints for `com.sou19.rockpaperscissors` (confirmed in [app.json](app.json)), and Firebase linking. |
| Postponed | Sound effects | The user is composing them; see §11. |

## 6. Android / iOS issues

**Safe areas:**
- `GameCanvas` bleeds every background 120 px past the canvas, and `CanvasEdges` places edge elements on the physical screen.
- Codex's onboarding fix adds a white fill sized `max(insets.top, frameTop)` only where `topFillColor` is passed, which is the onboarding screen only ([primitives.tsx:85](src/ui/primitives.tsx#L85)). No other screen gains padding.
- Correct by code reading. **Not re-verified on a device in this session.**

**App identity ([app.json](app.json)):**
- Name and slug are `temp_project`, and the scheme is `tempproject`.
- `ios.bundleIdentifier` is missing, which an iOS build requires.
- Icon and splash still point to the template paths. Check that they are the final art.

**Android permissions** that are not needed and that Play review will question:
- `RECORD_AUDIO`
- `READ_EXTERNAL_STORAGE` and `WRITE_EXTERNAL_STORAGE`
- `FOREGROUND_SERVICE` and `FOREGROUND_SERVICE_MEDIA_PLAYBACK`

Saving photos on Android 10+ needs no permission ([capture.ts:49](src/ui/capture.ts#L49)).

**iOS photo-library text:** `NSPhotoLibraryUsageDescription` says "to share your result image to Instagram". It should describe saving result images.

**Background music:** check on a device whether the music stops when the app is backgrounded. expo-audio's default is not to play in the background, but this was not verified.

**Expo Go limits:** react-native-share is a native module. In Expo Go only SAVE and MORE work. A dev or release build is needed for the WhatsApp/Instagram/… tiles. An EAS APK exists (see IMAGE_SHARING_REPORT.md).

**Template leftovers:**
- The `/explore` route is the Expo starter screen, and it is reachable.
- `/connection-preview` is a design-preview route.
- `@supabase/supabase-js` and `src/services/supabase.ts` are unused.

## 7. Multiplayer reliability and security risks

| Severity | Risk | Detail |
|---|---|---|
| **Critical (before public release)** | **Moves are visible before you choose** | `roundChoices.N.creatorChoice` is written into the shared room document as soon as a player picks. The opponent's client receives it. The UI hides it, but anyone with dev tools or a proxy can read it and always win. Fix: commit–reveal (store a hash first, reveal afterwards), or have a Cloud Function hold choices and settle the round. |
| **Critical (before public release)** | **Rules trust the clients** | [firestore.rules](firestore.rules) allows any signed-in user to **list** every room. Either seated player may write **any** field, including scores, the other player's choice and `roundWinners`. Anyone may take an empty seat and rewrite the whole document in the same write. Fix: per-field `diff().affectedKeys()` rules plus server-side settlement. |
| Medium | Backgrounding during a match | Switching apps for a moment immediately starts the opponent's 30-second countdown, because presence is reported as `active:false`. Returning within 30 s recovers. This is by design, but players may find it harsh. |
| Low | Username squatting and enumeration | The `usernames` rules allow one uid to reserve unlimited names. Public read also exposes the full name→uid list. |
| Low | Rules deployment unknown | The username rules had to be published by hand earlier. If they are not live, sign-up fails with PERMISSION_DENIED. Confirm in the Firebase console. |
| Low | Room-code space | With no cleanup, finished rooms slowly fill the 900,000-code space. There are 5 creation attempts before "oops". |

## 8. Authentication and session risks

- **Partial sign-up:** if `updateProfile` fails after the username is reserved (for example, the network drops):
  - The user is signed in but stays on SIGN UP.
  - A retry reports EMAIL TAKEN.
  - The next launch opens Home with a fallback name.
  - Low; rare.
- **Pages open without sign-in:** `/home`, `/settings` and `/gender` render while signed out if opened directly (tested on web). Online features still redirect to LOGIN. Low.
- **Email verification:** none. Optional.
- **Logout:** signs out, clears the session, and does `dismissAll` + `replace('/login')`. The account's local profile is kept for its next sign-in. Correct.

## 9. Navigation

- **Back buttons:** all have `canGoBack()` fallbacks to Home.
- **Android Back:** handled on lobby, game, online game and result/share screens.
- **iOS swipe-back:** iOS has no hardware Back. The native stack allows the swipe-back gesture by default. On the **game** and **online game** screens, swiping back would leave the match without the quit flow, and online without writing an exit. Recommend `gestureEnabled:false` for `game/*` in the Stack (unverified on iOS).
- **Pause → NEW DUEL:** this does `dismissTo('/home')` and then `replace('/online-lobby')`, which replaces Home in the stack. Back from the lobby still falls back to `replace('/home')`, so it works. Low.

## 10. Sharing status

Implemented as described in IMAGE_SHARING_REPORT.md:
- The real result scene, clouds included, is captured as a PNG at the moment Share is tapped. Buttons are not in the capture.
- The PNG is framed in the phone-and-hand artwork.
- From the custom pixel sheet:
  - **Download** saves to Photos, or downloads on web.
  - **More** opens the OS share sheet with the PNG.
  - The named-app tiles use react-native-share in native builds.
- The share design is unchanged.
- **Not re-run in this audit.** Delivery into third-party apps has never been verified on a phone.

## 11. Audio implementation readiness

**Current state:**
- [MusicProvider](src/components/MusicProvider.tsx) owns one looping BGM player (`assets/sounds/retro_bgm.wav`).
- [audioStore](src/store/audioStore.ts) persists `musicVolume` and `soundVolume` (0–5) plus `isMuted`; `isMuted` has no UI.
- **`soundVolume` drives nothing yet**, because no SFX exist. That is expected.
- The pause menu's SOUND toggle sets 0/4, so it forgets a level of 5. Low; fix it when SFX land.

**Recommended structure for when the files arrive:**
- Add one `src/audio/sfx.ts`:
  - Preload each effect with `createAudioPlayer`.
  - Expose `playSfx(name)`.
  - Scale volume by `useAudioStore.getState().soundVolume / 5`.
  - `seekTo(0)` before each play.
- Music and sound stay independent through the existing two volumes.
- Optional gameplay music: switch the source in MusicProvider using `usePathname()` for `/game*`.

| Sound | Where to call it |
|---|---|
| Button tap | `ArtButton` press ([primitives.tsx:162](src/ui/primitives.tsx#L162)). One central place, with a `sound` prop to override or silence per button. |
| Back/cancel | `BackButton` ([primitives.tsx:187](src/ui/primitives.tsx#L187)), CANCEL/DENY buttons (`sound="back"`). |
| Selection | `Arena` move buttons ([GameScreens.tsx:80](src/ui/GameScreens.tsx#L80)), gender tower press ([MenuScreens.tsx:174](src/ui/MenuScreens.tsx#L174)), mode choice ([MenuScreens.tsx:99](src/ui/MenuScreens.tsx#L99)). |
| Countdown tick | In `Arena`, an effect on `countdown` while `phase==='counting'`. This covers solo and online at once. |
| Shoot/reveal | In `Arena`, when `phase` becomes `'reveal'`. |
| Round win/loss/draw | In `Arena`, when `phase` becomes `'feedback'`, using `result`. |
| Match victory/defeat/draw | A mount effect in `SoloResultScreen` / `OnlineResultScreen` ([ResultScreens.tsx:131](src/ui/ResultScreens.tsx#L131), [:140](src/ui/ResultScreens.tsx#L140)). Play it once per result. |
| Friend joined | Lobby: when `room.joiner` goes from null to set ([OnlineLobbyScreen.tsx:108](src/ui/OnlineLobbyScreen.tsx#L108)). |
| Success | Account-created dialog ([AuthScreens.tsx:58](src/ui/AuthScreens.tsx#L58)), Settings save, ShareSheet Download success ([ShareSheet.tsx:110](src/ui/ShareSheet.tsx#L110)). |
| Error | `ArtworkDialog` error variants ([primitives.tsx:353](src/ui/primitives.tsx#L353)), the Oops/No-Internet mount, lobby messages. |

## 12. Prioritised recommendations

1. **Decide the draw rule** (§4.1).
2. **Before any public release:**
   - Harden the Firestore rules and move round settlement server-side, or use commit–reveal.
   - Add account deletion.
   - Fix the app identity (name, slug, scheme, bundle IDs, icons).
   - Trim the Android permissions.
3. **Stop accidental exits:** disable iOS swipe-back on the game screens.
4. **Data:**
   - Save the profile (gender, streak) to a `users/{uid}` document.
   - Add a room TTL or cleanup.
5. **Remove template leftovers:** `/explore`, `/connection-preview` (or guard it to dev), Supabase.
6. **Device pass:**
   - On the OnePlus and an iPhone: safe areas, keyboard, background music, Save/More share, a live Bo3 and Bo5 duel, and backgrounding mid-match.
   - The named share tiles, in the APK.
7. **After the audio arrives:** wire SFX per §11.

## 13. Tests performed

| Check | Result |
|---|---|
| `npx tsc --noEmit` | Pass (before and after the fixes). |
| `npx expo lint` | Pass, 0 problems. One unused-import warning appeared during the fixes and was removed. |
| Expo web dev server start | Pass; served on :8081. |
| `scripts/online_transactions_test.cjs` (new): runs the real `online.ts` transactions against an in-memory Firestore mock | **8/8 pass**: no rematch after an exit, normal rematch still works, correct exit seat, leaving during a just-accepted rematch, guest can't start, host can start, no start after the guest left, missing room. |
| `scripts/solo_flow_test.mjs` (new): headless Chrome plays complete solo matches | **4 runs (Bo3 ×3, Bo5 ×1), all pass**: outcome route matches the score, match length rule, rematch, pause→quit→home. No runtime errors. |
| Direct-route checks while signed out (9 routes) | No crashes. Results are as described in §3 and §8. |

### Live testing after the draw-rule change (owner asked for all testing)

All checks were run against the live Firebase project, using three throwaway accounts (`@example.com`). The accounts, their usernames and their rooms were deleted afterwards.

| Check | Result |
|---|---|
| `scripts/online_transactions_test.cjs` | **14/14 pass**: the 8 earlier checks plus 6 draw-rule cases (Bo3 three draws continue; 1-0 and 1-1 continue; ends 2-1; Bo5 2-0 continues; ends at 3). |
| `scripts/solo_flow_test.mjs` ×5 (Bo3 ×3, Bo5 ×2) | All pass. Every match ended with a winner; one Bo3 took 8 rounds because of draws. No runtime errors. |
| `scripts/online_flow_test.mjs` (new, live, two isolated browser players) | **12/12 pass.** The guest never sees the match-length choice. Bo3: a drawn round is replayed and the match ends 2:0 after 3 rounds; result screens show 2:0 / 0:2. Rematch request + accept works. **Ghost-match fix:** after a requester goes home, the request disappears, the host sees "YOUR FRIEND HAS LEFT" and can't start a match. Bo5: draw, then 1-0, continues. A host quitting mid-match shows the guest "YOUR FRIEND LEFT THE MATCH". No runtime errors. |
| Copy tile in a live room | It shows COPIED!, and Back closes and deletes the room. |
| In-app sign-up | Account created and the welcome dialog shown, which **confirms the username rules are published**. The same name in different case is rejected with USERNAME TAKEN, and no account is created for it. |

## 14. Tests not performed

- **Done since this list was written:** a live two-player match and sign-up/sign-in (see above).
- **F3 START-race:** only the mock covers it, because the race needs two exact-same-moment clicks.
- **Password reset and rename:** not run live.
- **`scripts/ui_multiplayer.mjs` is outdated:** it expects online results to move on by themselves. Use `scripts/online_flow_test.mjs` instead.
- **Any physical Android or iOS check in this session:** no device was connected.
- **Sharing browser suite:** not re-run this session (last results are in IMAGE_SHARING_REPORT.md).
- **iOS:** not tested at all; there is no device or simulator here.

## 15. Files modified in this audit

- `src/ui/online.ts`: added `startRoomMatch` and `leaveFinishedRoom`; `acceptRematch` now refuses after an exit.
- `src/ui/ResultScreens.tsx`: uses `leaveFinishedRoom`; hides the request and shows "YOUR FRIEND HAS LEFT".
- `src/ui/OnlineLobbyScreen.tsx`: START uses `startRoomMatch`; removed an unused import.
- `scripts/online_transactions_test.cjs`, `scripts/solo_flow_test.mjs`: new test scripts.
- `GAME_FLOW_AUDIT.md`: this report.

**Follow-up (owner request): room-code sharing uses the result share UI**
- `src/ui/ShareSheet.tsx`:
  - The supplied panel (`share_your_results_container.png` + 8 tiles) is now one shared `SharePanel`.
  - Room invites use it in place of the old generated tile grid.
  - WhatsApp, Twitter, Telegram, Mail, SMS and More send the invite text.
  - The first tile is **Copy** (the room screen's copy icon, new tile `assets/share_screen/copy.png`); it copies the invite text.
  - Instagram uses a PNG of the room-code screen and needs the native build.
  - Result-sheet behaviour and labels are unchanged.
- `src/ui/OnlineLobbyScreen.tsx`:
  - The sheet is rendered as a canvas overlay, so it is never in the snapshot.
  - The Back and COPY/SHARE buttons are hidden during capture.
  - Android Back closes the sheet before leaving the room.
- `src/ui/capture.ts`, `src/ui/captureWeb.ts`: several layers can be excluded from a capture (`testID="capture-hidden"` on web).
- Verified in the browser with a temporary preview route, deleted afterwards:
  - The sheet matches the mockup.
  - All five text tiles open the correct URLs with the room code.
  - Download produces a clean PNG: clouds in, buttons out.

No artwork, references, animations, typography, Firebase config or share-menu design was touched.

---

## Pre-publish checklist

- [x] Draw-rule decision implemented (draws are replayed).
- [x] Username rules published (confirmed by a live sign-up).
- [x] Firestore rules: strict room state machine (per-field, per-seat), no room listing, seat take-over limited to `joiner` + `status`. 84 emulator tests: `npm run test:rules`.
- [x] Hidden moves: commit-reveal (sha256 of move + secret) verified by the rules with `hashing.sha256`; results and scores must follow from the revealed moves; a stalled reveal forfeits after 20 s. No Cloud Functions / Blaze plan needed.
- [x] Rules deployed and confirmed in the console (rooms + usernames + profiles), 28 Nov 2026. **Publish `firestore.rules` together with the new app build:** older app versions cannot play online under the new rules.
- [x] In-app account deletion (also releases the username): Settings → Delete account, password re-check (Google popup on web). Tested live on Firebase.
- [x] Profile (avatar, streak) stored in `profiles/{uid}`, restored on a new phone, deleted with the account.
- [x] Room cleanup: the last player out deletes a finished room; every room carries `expireAt` (+24 h). Optional TTL safety net for crashed/abandoned rooms: needs the Blaze (billing) plan; when on Blaze, Google Cloud console → Firestore → Time to live → collection group `rooms`, field `expireAt`, offset 0. Skipped for now (project is on Spark).
- [x] `app.json`: name "Rock Paper Scissors", scheme `rockpaperscissors`, `ios.bundleIdentifier` `com.sou19.rockpaperscissors`, icons and splash from `assets/logo`. Slug kept as `temp_project` (it is tied to the EAS project).
- [x] Android permissions trimmed (microphone, foreground service, photo access, overlay blocked; music no longer plays in the background); iOS microphone prompt removed and photo text corrected.
- [x] iOS swipe-back disabled on game and result screens.
- [x] Removed `/explore`, `/connection-preview`, the Expo starter components and the unused Supabase packages.
- [ ] Privacy policy: `docs/privacy-policy.html` (contact email added). Turn on GitHub Pages (Settings → Pages → `main` / `docs`); URL: https://sourish-19.github.io/rock-paper-scissors/privacy-policy.html. Put it in the store data-safety / privacy forms.
- [ ] Sound effects wired (§11) once supplied; pause toggle remembers its level.
- [ ] Device pass on Android and iOS: safe areas, keyboard, audio in background, live Bo3/Bo5, reconnect, Save/More/app-targeted share.
- [ ] (Later) Native Google sign-in.
