# FI-CMIS Mobile (Android APK via Expo / EAS)

Branded Android app for **Family Impact Case Management Information System (FI-CMIS)**, pre-configured to connect to your live server at `http://212.90.121.97:3042`.

## Features
- Native Corporate Trust splash screen, status bar, and 1024×1024 Android adaptive icon
- Android hardware Back button navigation & pull-to-refresh
- Cleartext HTTP traffic enabled (`usesCleartextTraffic: true`) for IP-based servers
- Graceful offline retry screen for low-connectivity field visits
- In-app **Server Settings** (`⚙`) so staff can switch URLs anytime (e.g. when adding HTTPS domain) without rebuilding the APK

## Build a Downloadable `.apk` File (Cloud — No Android SDK Needed)

1. Sign in to your free Expo account (one time):
   ```powershell
   cd mobile
   npx eas-cli login
   ```
2. Build the installable Android `.apk`:
   ```powershell
   npm run build:apk
   ```
   When prompted to generate an Android Keystore, press **Enter (Yes)**. When the build finishes (~5–10 minutes), EAS gives you a **direct download link and QR code** for the `.apk` file!

## Instant Test on Your Phone (No Build Wait)
Install **Expo Go** from the Google Play Store, then run:
```powershell
cd mobile
npm start
```
Scan the QR code with Expo Go to open FI-CMIS Mobile immediately.
