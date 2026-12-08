<p align="center">
  <img src="docs/readme/banner.png" alt="Rock Paper Scissors: play solo, duel friends online" width="100%">
</p>

<p align="center">
  <a href="https://rock-paper-scissors-59w.pages.dev"><img src="https://img.shields.io/badge/PLAY_IN_BROWSER-ffd600?style=for-the-badge&logo=googlechrome&logoColor=000" alt="Play in browser"></a>
  <a href="https://sourish-19.itch.io/rock-paper-scissors"><img src="https://img.shields.io/badge/DOWNLOAD_FOR_ANDROID-0087ed?style=for-the-badge&logo=android&logoColor=fff" alt="Download for Android"></a>
  <a href="https://sourish-19.github.io/rock-paper-scissors/privacy-policy.html"><img src="https://img.shields.io/badge/PRIVACY_POLICY-d4040b?style=for-the-badge" alt="Privacy policy"></a>
</p>

<p align="center">
  <b>A pixel-art Rock Paper Scissors with real-time online duels, designed and built by two friends.</b><br>
  React Native · Expo · TypeScript · Firebase
</p>

<p align="center">
  <img src="docs/readme/screens.png" alt="Home, solo match, victory, online 1v1 result and defeat screens" width="100%">
</p>

<br>

<img src="docs/readme/tab-play.png" alt="Play" height="46">

| Platform | How |
|---|---|
| 🌐 **Browser** | [rock-paper-scissors-59w.pages.dev](https://rock-paper-scissors-59w.pages.dev), nothing to install |
| 🤖 **Android** | Download the APK from [itch.io](https://sourish-19.itch.io/rock-paper-scissors) and allow installs from your browser if asked |
| 🍎 **iPhone / iPad** | Open the browser link in Safari, then *Share → Add to Home Screen* |

<br>

<img src="docs/readme/tab-features.png" alt="Features" height="46">

<table>
<tr>
<td width="58%" valign="top">

- ⚔️ **Solo challenge** against a bot, best of 3 or best of 5
- 🌐 **Online duels** with private six-digit room codes, rematches and reconnection
- 👑 **Progression:** crowns, win streaks and a results podium
- 📤 **Share cards:** export your result as an image
- 🔐 **Accounts:** Google or email sign-in, unique usernames, in-app account deletion
- 🎵 **Original sound and music** with separate sound and music toggles
- ✨ **8-bit motion:** sprite-stepped animation across every screen, true to the pixel art

</td>
<td width="42%" align="center">
<img src="docs/readme/gameplay.gif" alt="Gameplay preview" width="300">
</td>
</tr>
</table>

<br>

<img src="docs/readme/tab-engineering.png" alt="Under the hood" height="46">

A simultaneous-move game played over the network has to be **fair**, **secure** and **resilient**. Most of the engineering went into those three things.

**🔐 Cheat-resistant moves (commit-reveal)**
Whoever moves second could otherwise read the first move from the database. Each player first writes only `sha256("<move>:<secret>")`, using a 128-bit random secret. Real moves are revealed only once both commitments exist, and the server checks every reveal against its commitment. [`firestore.rules`](firestore.rules) enforces this, so it holds even against a modified client. *([`src/ui/moveSecret.ts`](src/ui/moveSecret.ts))*

**📡 Connection handling**
Players send a presence heartbeat every 5 s. A player is treated as gone after 15 s, and a dropped player has 30 s to reconnect before the match is decided. Every decision compares **server timestamps**, never a phone's clock, so a wrong device time can't win or forfeit a game. *([`src/ui/connectionPolicy.ts`](src/ui/connectionPolicy.ts))*

**🛡️ Server-enforced rules and a security audit**
- About 360 lines of Firestore rules validate room transitions, moves, scores and profile writes.
- Usernames are reserved through atomic transactions, and names can be checked before sign-up without exposing anyone's email.
- Room codes are uniformly random (CSPRNG with rejection sampling).
- The threat model assumes a signed-in attacker with the SDK in a browser console. See the [security audit](notes/SECURITY_AUDIT.md).

**🧪 Tested**
- An emulator-based rules test suite (`npm run test:rules`) that touches no live data
- End-to-end solo and online flow tests, plus room-transaction tests, in [`scripts/`](scripts)
- A full [game-flow audit](notes/GAME_FLOW_AUDIT.md) that fixed 23 logic edge cases (rematches, abandoned rooms, streak sync, back navigation)

<br>

<img src="docs/readme/tab-stack.png" alt="Tech stack" height="46">

| Layer | Tools |
|---|---|
| App | React Native, Expo SDK 57, Expo Router, TypeScript |
| State and motion | Zustand, Reanimated |
| Backend | Firebase Authentication (Google + email), Cloud Firestore and security rules |
| Audio and sharing | expo-audio, react-native-view-shot, expo-sharing |
| Delivery | EAS Build (Android), Cloudflare Pages (web), GitHub Pages (privacy policy), itch.io |

```
app/            Expo Router screens: onboarding, auth, home, game, online lobby, results, settings
src/ui/         Screen components, online room logic, commit-reveal, connection policy
src/store/      Zustand stores (game, audio)
src/lib/        Firebase, Google sign-in, profile sync, sound effects
firestore.rules Server-side rules for rooms, profiles and usernames
scripts/        Rules tests, end-to-end flow tests, web build helpers
docs/           Privacy policy (served by GitHub Pages) and README art
notes/          Design, audit and engineering notes
```

<br>

<img src="docs/readme/tab-run.png" alt="Run it locally" height="46">

```bash
npm install
npx expo start          # press w for the web version
```

- **Android:** native Google Sign-In needs a development build (Expo Go won't work): `npx expo run:android`, or `eas build --profile development`.
- **Rules tests:** `npm run test:rules` runs the Firestore emulator (needs Java 21+).
- **Web release:** `npm run build:web` exports the static site, and `npm run deploy:web` publishes it to Cloudflare Pages.

<br>

<img src="docs/readme/tab-team.png" alt="The team" height="46">

<p align="center">
  <img src="docs/readme/team.png" alt="Sourish: design and code. Sreyansh: sound, music and code." width="100%">
</p>

| | |
|---|---|
| **Sourish** | Game and UI design, pixel art, animation, engineering |
| **Sreyansh** | Sound design, music, engineering |

<sub>Additional CC0 audio from freesound.org: "Rivalry - 8 bit music loop" by michorvath, "8-Bit Text Blip" by SomeGuy22, "8-Bit Game Start" by Qvantor, "Objective Complete" by Jerimee, "Game Start" by plasterbrain.</sub>

<br>

<img src="docs/readme/tab-privacy.png" alt="Privacy" height="46">

The game stores only what it needs to run: your sign-in email, username, avatar choice and win streak, plus the data an online match needs while it is played. You can delete your account and data from **Settings → Delete account**. The full [privacy policy](https://sourish-19.github.io/rock-paper-scissors/privacy-policy.html) explains what is collected and why.
