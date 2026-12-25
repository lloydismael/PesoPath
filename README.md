# 🌿 PesoPath: Budget Tracker, Debt-Freedom Planner & Installment Tracker

PesoPath is a plain HTML, CSS and JavaScript app for web, Android and iOS. Sign up or log in with Google, Facebook or email and password. Supabase Auth identifies the account; PostgreSQL keeps its financial records in sync. Azure Static Web Apps still hosts the web client.

## ▶️ Run it in VS Code
1. Open the checkout and run `npm ci` with Node 22+. This copies the Supabase browser SDK into the app for offline use.
2. Configure accounts below. Without a project, the app shows **Account setup required** and leaves existing records untouched.
3. Run `npm start` and open <http://localhost:52731/>. Use localhost or HTTPS, not a `file:` URL.

`npm test` runs the local regression tests. `npm run test:ui` needs Chrome or Edge (set `CHROME_PATH` if needed). Use `npm run test:ui -- account` for just the account flows. Tests use synthetic data and simulated Supabase responses; no project or provider credentials are needed.
When updating cached web assets, keep the asset versions in `index.html` and the service-worker `VERSION` in sync; the tests check this.

### Configure accounts before publishing
1. In the intended Supabase project, run [schema.sql](supabase/schema.sql) **once** in the SQL editor. It creates one revisioned snapshot per user. Row-level security restricts access to the owner; concurrent updates use the revision to detect and merge changes.
2. In **Authentication**, enable email/password, Google and Facebook. Register the callback URL shown by Supabase (normally `https://<project-ref>.supabase.co/auth/v1/callback`) with Google and Meta. Enter provider credentials in Supabase only. Configure email delivery for confirmation and password resets.
3. Set the Supabase **Site URL** to the production HTTPS app URL. Allow the exact return URLs below in **Redirect URLs**. Replace the example host with the deployed host. If the app opens at another path, allow that path too.

   | Client | Sign-in and confirmation | Password reset |
   |---|---|---|
   | Web | `https://app.example.com/` | `https://app.example.com/?recovery=1` |
   | Local development | `http://localhost:52731/` | `http://localhost:52731/?recovery=1` |
   | Android and iOS | `ph.pesopath.app://auth/callback` | `ph.pesopath.app://auth/callback?recovery=1` |

4. Set `url` (HTTPS project origin, no trailing slash) and `publishableKey` (`sb_publishable_…`) in [config.js](js/config.js). These values ship in all clients. **Never put provider secrets, database credentials or service-role keys in the app.** Run `node js/config.js` to check the format. The Azure workflow blocks an unconfigured release; it does not provision or test the live project.
5. Rebuild native apps after configuration. Test each provider, email confirmation and **Forgot password?** on web and both native platforms. Open email links in the same browser profile or native installation that requested them: the PKCE verifier stays there. Test offline edits and reconnection on two devices with the same test account, then confirm a different account opens separate records.

For packaged builds, set `PESOPATH_SUPABASE_URL` and `PESOPATH_SUPABASE_PUBLISHABLE_KEY` together in the build environment or as GitHub Actions repository **variables**. These public values override the source configuration in the generated web, Android and iOS bundles. `npm start` serves the source configuration directly. Use the same project on all platforms. The production workflow calls the iOS build from `main`; it does not require a separate mobile branch.

### Using the tracker
The Express home screen combines the remaining budget and quick expense actions with the detailed financial overview. Use **Settings ? Appearance** to choose a palette, accent and Auto, Glass or Solid surfaces. Glass falls back to Solid when unavailable. Reduce motion disables transitions without changing navigation.
Tap the month in the header to choose a month and year, or use the arrows to move one month at a time. The picker also has a **This month** shortcut.
On iPhone, use the eye icon to hide or show amounts and the moon/sun icon to switch appearance. The Home Screen web app keeps these controls, guide headers and dialogs below the status bar. After a web update, open the app online, then close and reopen it to load the refreshed offline version.
Form dialogs scroll vertically only. Fields fill the available width on phones, and paired fields share the row evenly on wider screens.

### Press F5 to run & debug
**Without Supabase:** select **PesoPath (Local preview)** in Run and Debug and press **F5**. This starts a loopback-only server at <http://127.0.0.1:5183/>. Use only test data. Google and Facebook simulate the same account as **Log in** with `member@example.test` / `test-only`. No real emails are sent or cloud records created. The simulated cloud lasts for the tab session; local records can persist. To stop the server, terminate **Start PesoPath preview** in the Terminal menu.

**With Supabase configured:**

1. Open the **Run and Debug** view (`Ctrl+Shift+D`) — or press **F5** directly.
2. Pick **PesoPath (Integrated Browser)**, **PesoPath (Edge)** or **PesoPath (Chrome)** from the dropdown.
3. Press **F5** (or the ▶ button).

That starts a local server on <http://localhost:52731> and opens the app in the debug browser, so breakpoints in `js/*.js` work. Stop debugging with **Shift+F5**. Terminate the server task before starting another instance on the same port. To run the server alone, use **Terminal → Run Task → Start PesoPath** or `npm run serve`.

### Where things live
- `android/` and `ios/` are separate native projects that both use the web app in this checkout. Leave them in place.
- `dist/` is generated by `npm run web:copy`; `node_modules/` is installed by npm. VS Code hides both from the Explorer.
- `artifacts/Installers/` keeps local APKs and IPAs. `artifacts/Backups/` holds local rollback copies. Git ignores `artifacts/` and the preview does not serve it. Do not serve or upload the entire checkout with a generic static server; use the provided preview or publish only the web files.
- Use `main` for the combined application. Older worktrees and archived installers do not automatically receive changes from `main`. Start the preview from this checkout.

## 📱 Install on your phone (Android / iOS)
Two routes: a **native app** (real `.apk` / iOS build) or a **PWA** (fast, no store).

---

### Option A — Native Android APK
The app is wrapped with [Capacitor](https://capacitorjs.com), so it runs in a native shell: own launcher icon, splash screen, no browser UI.

Build a fresh APK after configuring accounts. Older packages lack the native sign-in plugins. Copy the new APK to your phone and tap it. You'll need to allow *Install unknown apps* for that source. Android rejects an update signed with a different certificate.

Rebuild it yourself:
```bash
npm install
npm run android:apk      # → android/app/build/outputs/apk/debug/app-debug.apk
npm run android:open     # optionally opens Android Studio to run/debug on a device
```
Requires JDK 17 + Android SDK build-tools 34; the build reads `ANDROID_HOME` or `android/local.properties`.

**Install over USB instead of copying the file:**
```bash
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

**Signed release build (for sharing / Play Store):**
1. Reuse the existing release keystore and alias. Only for a first release, create a key with `keytool -genkey -v -keystore pesopath.jks -keyalg RSA -keysize 2048 -validity 10000 -alias pesopath` and keep it safe.
2. `npm run android:sync`, then `cd android && gradlew.bat assembleRelease`
3. Sign the output with `apksigner` (or add `signingConfigs` in `android/app/build.gradle`).

The app id is `ph.pesopath.app` — change it in `capacitor.config.json` before publishing.

---

### Option B — Native iOS app
The Xcode project is already generated in [`ios/`](ios) (bundle id `ph.pesopath.app`, iOS 13+, branded icon + splash, shared `App` scheme). iOS builds are fundamentally different from Android:

- Xcode and the iOS SDK **only run on macOS** — there is no Windows toolchain.
- A device install must be **code-signed** with an Apple ID (free signing = the app expires every 7 days, max 3 apps; paid Apple Developer = 1 year).
- Dark mode uses an OLED-black background on iOS, Android, and web. **Settings** provides appearance and privacy controls on every platform; iPhone also has them in its header. Privacy hides summary and chart amounts, not editable fields, exported data, or the underlying local storage.

Use a fresh Xcode or workflow build. Replacing web assets in an older IPA will not install the sign-in plugins or register the callback scheme. Keep the same Apple ID and bundle ID when updating, and export a backup first; the sideloading tool can still change the signing identity or App ID.

Pick whichever matches your situation:

#### B1 — No Mac: build in the cloud, sign on Windows (free)
1. Push this folder to a GitHub repo (private is fine).
2. **Actions → Build iOS app (unsigned IPA) → Run workflow**. The workflow at [.github/workflows/ios-build.yml](.github/workflows/ios-build.yml) runs on a `macos-latest` runner, produces `PesoPath-unsigned.ipa`, and uploads it as an artifact.
3. Download the artifact, then install **Sideloadly** (<https://sideloadly.io>) or **AltStore** on your Windows PC.
4. Connect the iPhone, drag the IPA into Sideloadly, enter your Apple ID, press **Start**. iOS will ask you to trust the developer in **Settings → General → VPN & Device Management**.
   *Free Apple IDs re-sign every 7 days; a paid developer account gives 1 year.*

> The IPA is unsigned on purpose — Apple's signing certificates can't be stored in a public workflow without secrets. If you have a paid account, add `IOS_CERTIFICATE_P12`, `IOS_CERTIFICATE_PASSWORD`, `IOS_PROVISIONING_PROFILE`, `APPLE_TEAM_ID` as repo secrets and swap the last step for `xcodebuild -exportArchive`.

#### Sideloading the unsigned IPA from Windows (Sideloadly)
The `.ipa` is not signed, so Windows Explorer / Apple Configurator cannot install it — it must be re-signed with your own Apple ID first. Sideloadly does that locally.

0. **Prerequisites:** [Sideloadly](https://sideloadly.io) plus *iTunes* and *iCloud* installed from <https://apple.com/itunes> and <https://support.apple.com/106240> (not the Microsoft Store versions — Sideloadly needs Apple's USB drivers / `AppleMobileDeviceService`).
1. **Apple account:** enter your credentials directly in Sideloadly when prompted; do not share them in chat. According to Sideloadly, app-specific passwords work only with a paid Apple Developer account and anisette disabled.
2. Connect the iPhone by USB → tap **Trust This Computer** → enter the passcode. Sideloadly should list the device with its iOS version.
3. Drag `PesoPath-unsigned.ipa` from your workflow into the **IPA** box.
4. Type your Apple ID into the **Apple ID** field, then **Start**. Sideloadly generates a signing certificate, signs, and installs (1–3 min).
5. **Trust the developer** on the phone: *Settings → General → VPN & Device Management → <your Apple ID> → Trust*.
6. **iOS 16+ only:** enable *Settings → Privacy & Security → Developer Mode → On*, then restart the iPhone and confirm.

Limits with a **free** Apple ID: the app works for **7 days**, max **3 sideloaded apps**, and you re-run Sideloadly to refresh. A paid Apple Developer account extends that to 1 year. Before updating, export a JSON backup and verify that it can be restored; reinstalling or changing the signing identity can remove access to local data.

Alternative tools: **AltStore/AltServer** (auto-refreshes over Wi-Fi while the PC is on), **SideStore** (refresh on-device), **ESign** (needs a certificate).

Troubleshooting:
| Symptom | Fix |
|---|---|
| "Unable to install … maximum number of apps" | Delete another sideloaded app (free ID limit is 3) |
| App installs but won't open | Trust the developer in step 5; on iOS 16+ check Developer Mode |
| "Could not find device" | Reinstall Apple's iTunes + iCloud, restart `AppleMobileDeviceService` |
| Stops working after ~7 days | Back up your data if possible, then re-run Sideloadly with the same Apple ID |
| `guru meditation` / anisette error | Consult Sideloadly's troubleshooting guidance for the specific error |

#### B2 — You have access to a Mac
```bash
npm install
npm run ios:sync          # copy web assets + pod install
npm run ios:open          # opens ios/App/App.xcworkspace in Xcode
```
In Xcode: select the **App** target → *Signing & Capabilities* → choose your Team (add your Apple ID under *Xcode → Settings → Accounts* if it's not listed) → pick your iPhone as the destination → **Run** (⌘R).

Requirements on that Mac: Xcode 15+, CocoaPods (`brew install cocoapods`), Node 22+.

CLI equivalent (device must be trusted + connected):
```bash
cd ios/App && pod install && xcodebuild -workspace App.xcworkspace -scheme App \
  -configuration Debug -destination 'generic/platform=iOS' -allowProvisioningUpdates build
```

#### B3 — TestFlight / App Store
Needs a paid Apple Developer account ($99/yr). Archive in Xcode (*Product → Archive → Distribute App → App Store Connect*), then add testers in App Store Connect → TestFlight. Bundle id must be registered and the icon must be opaque (already is).

#### B4 — Fastest check on an iPhone (no signing at all)
Use the PWA route below — Safari → *Share* → *Add to Home Screen*. Same code, full-screen, works offline, no Apple ID.

---

### Option C — PWA (Android and iOS)
Use HTTPS (or localhost for development). After configuring accounts and running `npm ci`, run `npm run web:copy` and publish only `dist/` to the registered host, or use the Azure workflow below. Publishing the repository root directly omits the generated SDK. The first sign-in and app-shell download require a connection.

- **Android (Chrome/Edge):** open the HTTPS link → **⋮** → **Install app**
- **iPhone (Safari only):** open the link → **Share** (□↑) → **Add to Home Screen**

### Updating later
Re-upload the files (or push to the repo) and reopen the app; the service worker fetches the new version on next launch. Clearing site data also deletes the app's locally stored finances; export a backup first if you need to clear it.

Files that make the PWA work: `manifest.json` (name, icons, standalone display) · `sw.js` (offline cache of the app shell) · `icons/` (192/512/maskable + Apple touch icon) · the `manifest`/`theme-color`/`apple-*` tags in `index.html`.

### Azure Static Web Apps deployment
The resource-group-scoped template [`infra/main.bicep`](infra/main.bicep) defines a new Free Static Web App in East Asia. Deploy it to the intended subscription and resource group after reviewing the Azure deployment and costs. It does not modify the existing web apps. The production workflow [`azure-static-web-apps.yml`](.github/workflows/azure-static-web-apps.yml) runs from `main` or by manual dispatch from `main`.

To create the resource after approval, supply the intended subscription and resource group:

```powershell
az deployment group create --subscription '<subscription-id>' --resource-group '<resource-group>' --template-file infra\main.bicep
```

Pushes to `main` matching the workflow paths deploy the tested web app only. Set the two public Supabase variables above and the Azure deployment secret under **Settings → Secrets and variables → Actions**. Web-only deployments replace the entire site, including any previously published installers.

For a full release, manually run the Azure workflow on `main` with `include_mobile` checked. Only this mode requires the four Android secrets below.

| Secret | Value |
|---|---|
| `AZURE_STATIC_WEB_APPS_API_TOKEN` | Deployment token for the new Static Web App |
| `ANDROID_KEYSTORE_BASE64` | Base64 encoding of the existing Android release keystore |
| `ANDROID_KEYSTORE_PASSWORD` | Keystore password |
| `ANDROID_KEY_ALIAS` | Alias of the existing release key |
| `ANDROID_KEY_PASSWORD` | Password for that key |

For example, the keystore can be sent directly to GitHub from PowerShell without putting it in the repository or chat:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes('C:\path\to\release.jks')) | gh secret set ANDROID_KEYSTORE_BASE64
```

Configure the other secrets in GitHub without sharing their values. Full releases test the site, build and verify a release APK signed with that existing key, call the unsigned iOS build, and deploy only the staged web assets and packages. Missing packages or signing credentials block a full release. Standard GitHub-hosted runner minutes are free for public repositories; artifact storage or private-repository usage may be billed. The public APK and unsigned IPA are offered to Android and iOS browsers respectively; the IPA must be signed before sideloading. Downloads are not available offline. The existing manually triggered iOS workflow remains available for standalone IPA builds.

After creating the Azure resource, find its deployment token in the Static Web App's **Manage deployment token** page and enter it directly as the GitHub secret; do not commit or paste it into chat.

Export a JSON backup before switching to the Azure origin or replacing an installation. Web, PWA, and native app storage are separate; Android also rejects an update signed with a different key, potentially requiring an uninstall and loss of local app data.

### Accounts, migration and offline use
- **Upgrading from local-only storage:** sign in on the original installation or web origin. Check the account and record counts before choosing **Sync my records**. Enter the existing device PIN if prompted. Choose **Use another account** instead if the records aren't yours. The unassigned copy is removed only after the account copy is saved locally.
- **Merging:** PesoPath combines device and cloud records, flagging possible duplicates and conflicting edits. Review each choice, use **Undo last decision** if needed, then select **Continue** to save.
- **Offline:** after the first successful sign-in, stay signed in to work offline. Changes are saved locally and retried on reconnect. Check **Settings → Sync now** and wait for **Synced** before clearing storage or switching devices. Clearing site data or uninstalling can lose unsynced changes.
- **Privacy:** signing out ends access in the app but retains that account's local copy. Financial records in `localStorage` and exported JSON are not encrypted by the app. Use a trusted device. The PIN, privacy mode, appearance and demo records do not sync. Session data is stored separately in the iOS Keychain or IndexedDB on other platforms and excluded from backups.
- **Delete account:** outside demo mode, finish syncing, then use **Settings ? Delete account**. Sign in again with the same identity and confirm separately. This removes the PesoPath account and cloud workspace, not the Google or Facebook account. Other devices can retain offline copies. For an existing `peso_workspaces` installation, apply only the self-service deletion section of [schema.sql](supabase/schema.sql). Do not apply the old optional guest-sync schema alongside it.
- **Backups:** export JSON before moving to another origin or installation. Restoring a personal backup **replaces** the current records rather than merging them. Both restore and **Clear all** sync to other devices on the same account. Demo changes stay separate.

## 🧭 Guided first-time setup (new in v1.2)
After signing in with an empty workspace, a **welcome screen** asks: *Set up my own money* (recommended) or *Explore with demo data*. **Settings → Clear all** starts guided setup again.

**The steps, most important first:**
| # | Step | Priority | Can skip? |
|---|---|---|---|
| 1 | Tell us about you & your income (name, take-home pay, paydays) | 🚩 Required | – |
| 2 | Add where your money is (bank, e-wallet, cash) | 🚩 Required | – |
| 3 | Record your latest income ("Income" is pre-selected) | 🚩 Required | – |
| 4 | List your debts | 💳 Recommended | "I have no debts" |
| 5 | Add your installments | 💳 Recommended | ✓ |
| 6 | Add recurring bills | 💳 Recommended | ✓ |
| 7 | Create your monthly budget (✨ one-click 50/30/20 suggestion) | 🎯 Recommended | – |
| 8 | Start your emergency fund | 🎯 Recommended | ✓ |
| 9 | Pick your payoff strategy (only shown if you added debts) | 🎯 Recommended | ✓ |

**How it guides you:**
- **Spotlight:** the screen dims and the exact button to click gets a glowing outline, with a tooltip explaining why.
- **Highlighted fields:** inside each form, the fields to fill are outlined and numbered 1→N, each with a 👉 hint. They turn green with a ✓ when filled, and the Save button pulses.
- **Locks:** steps unlock in order (for example, you can't record income before adding an account). Trying to skip ahead takes you to the step you need first.
- **Auto-advance:** each finished step is detected automatically, and a card offers *Next: … Continue →*.
- **Progress:**
  - On Home: a setup card plus the full checklist.
  - A floating **Setup guide · x/N** button opens a checklist drawer.
- **Finish screen:** shows your daily, payday and weekly routine.
- **Restart anytime:** go to **Settings → Restart guide**.

**Smart helpers:**
- **✨ Suggest my budget:** starts from your income, uses your bills as each category's minimum, sets Debt Payment to your debt minimums and Installments to your monthly amortizations, and warns you if your debts are too high. Every amount is editable, and a live check shows when "every peso has a job."
- **Debt interest:** In **Debts → Add debt** or **Edit debt**, enter a current balance and a known APR to preview the next month’s interest. For a fixed-payment loan, leave APR blank and enter the fixed monthly payment and number of payments remaining. PesoPath estimates the annual rate and remaining interest, assuming equal monthly payments with no fees. For credit cards or other debts with variable payments, use the lender’s APR instead.
- **Bill categories:** guessed from the name (Rent → Housing, Meralco/PLDT → Utilities, Netflix → Subscriptions).
- **Empty pages:** each one has a clear call-to-action instead of showing zeros.

## Peso Express navigation

- **Home** — The train follows the calendar, not spending. Past months end at the last stop; future months start at the first. The ticket subtracts all expenses from category budgets plus enabled rollover. Income and transfers do not use the budget. Tap the ticket to adjust allocations, or use a shortcut to log an expense.
- **Wallets** — Manage accounts, balances, transfers and categories. Transfers default to the selected month and don’t change the combined balance, which excludes separate savings goals.
- **Activity** — Log income, expenses and transfers, search the selected month, or import/export CSV. New entries default to the selected month, clamped to its last day.
- **Payments** — Review unpaid bills, debt minimums less recorded payments, and outstanding installment terms through the selected month. Open Debts for payoff strategies or Installments for the timeline and forecast.
- **More** — Open Budget (category, 50/30/20, envelope, paycheck), Goals, Reports, setup or Settings (privacy, dark mode, PIN, JSON backup and restore).

Desktop also provides direct sidebar links. Existing bookmarks and local financial records are unchanged.

## 📁 Structure
```text
js/config.js        # Public Supabase settings and deployment preflight
js/account-view.js  # Login, registration, password recovery, import and review screens
js/accounts.js      # Authentication, session lifecycle and sync scheduling
js/session-vault.js # IndexedDB adapter for Supabase session storage
js/native-auth.js   # Capacitor browser and app URL callbacks
js/workspace.js     # Account-scoped storage, legacy import and pending changes
js/merge.js         # Three-way reconciliation and duplicate decisions
supabase/schema.sql # Workspace table, ownership policy and revision trigger
js/guide.js         # Setup guide: steps, priorities, spotlight, field highlights, auto-advance
js/store.js         # Data, demo seed, first-run detection, onboarding state, migration
js/installments.js  # Installment engine
js/debt.js          # Payoff engine
js/ui.js            # Forms, modal hooks, SVG charts
js/views.js         # Pages
js/express-art.js   # Peso Express icons, train and financial illustrations
css/express.css     # Responsive Peso Express theme and layouts
js/app.js           # Router, actions, profile wizard, budget suggestion
manifest.json       # PWA metadata so the app can be installed on a phone
sw.js               # Service worker: offline app-shell cache
icons/              # App icons (192/512/maskable + Apple touch icon)
capacitor.config.json # Native (Android/iOS) wrapper config: appId, appName, webDir
scripts/copy-web.js # Copies the static app into dist/ for native builds
android/            # Generated Capacitor Android project (Gradle)
ios/                # Generated Capacitor iOS project (Xcode/CocoaPods)
.github/workflows/  # CI: macOS job that builds an unsigned iOS IPA
```
