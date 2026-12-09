# Store release requirements

What each store needs before the app can be published, and the rules that
shape features. Check the current store policies at release time; they change.

## Both stores

- **D-U-N-S number** for publishing as an organization. Free, can take weeks:
  request it early.
- **Privacy policy** at a public URL, covering account data, push tokens and
  analytics (`web_events`).
- **Account deletion** inside the app and on the web. The backend already has
  `DELETE /api/profile/account` (`server/accounts/routes.py:738`); the app needs
  a screen for it.
- **Demo account** for reviewers, because the app requires a login.

## Google Play

- Developer account (one-time fee); organization accounts need the D-U-N-S.
- Signed Android App Bundle (AAB), current target API level.
- Data safety form: what is collected (email, push token, usage), why, and
  whether it is shared.
- Notification permission is asked at runtime on Android 13+; ask in context
  (when the user creates the first alert), not at first launch.
- Digital subscriptions sold in the app must use Google Play Billing (D-10).

## Apple App Store

- Apple Developer Program, yearly fee; organization enrollment needs the
  D-U-N-S.
- Builds and signing on macOS (CI runner).
- **4.2 Minimum functionality:** an app that is only a website in a wrapper is
  rejected. Push alerts, the watchlist and native sign-in are the answer.
- **4.8 Login services:** offering Google sign-in requires an equivalent
  privacy-focused option; Sign in with Apple satisfies it.
- **3.1 Payments:** digital subscriptions sold in the app must use in-app
  purchase. Unlocking a subscription bought on the web is the open risk:
  review may ask for PRO to be purchasable in the app too (D-10).
- Push needs an APNs key uploaded to Firebase.
