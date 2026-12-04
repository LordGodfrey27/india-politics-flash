# Phone apps

## 1. Installable web app (live now, free)
The GitHub Pages site is a Progressive Web App: `manifest.webmanifest`, icons and an offline service worker
(`assets/app/`, copied into the site by `build-standalone --static`). Icons are regenerated with `python3 scripts/make-icons.py`.
- Android (Chrome): open the site → menu → **Install app**.
- iPhone (Safari): open the site → Share → **Add to Home Screen**.
News data is always fetched live; the cached copy is only shown when offline (status shows "Delayed").

## 2. Google Play (Trusted Web Activity) — needs the owner's Play Console account (US$25 once)
1. Digital Asset Links must be served from the domain root (`/.well-known/assetlinks.json`). A GitHub *project* page
   cannot do that; use a custom domain or a `LordGodfrey27.github.io` user-site repo.
2. `bubblewrap init --manifest=<site>/manifest.webmanifest`, `bubblewrap build` → upload the .aab in Play Console.
3. Play requires a privacy policy, a News app declaration, and (new personal accounts) closed testing with 12 testers for 14 days.

## 3. Apple App Store — needs Apple Developer Program (US$99/year) and a Mac/Xcode or cloud build
A plain website wrapper is commonly rejected under App Review Guideline 4.2 (Minimum Functionality); a native
feature such as push notifications for breaking flashes or saved stories is needed for a realistic chance.
