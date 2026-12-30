# Rigel on Android

The app is a Trusted Web Activity: your deployed Rigel site, run full screen by the phone's browser. Updating the
website updates the app.

1. Actions → **Android app** → Run workflow, then download `rigel-android` from the run.
2. Open the APK on your phone and allow installing from that source.
3. Sign in, then Settings → Notify me on this device.

Without a signing key the build is a debug build and shows a thin browser bar. To remove it:

```
keytool -genkeypair -v -keystore rigel.keystore -alias rigel -keyalg RSA -keysize 2048 -validity 10000
base64 -w0 rigel.keystore      # repository secret ANDROID_KEYSTORE_BASE64
```

Set `ANDROID_KEYSTORE_PASSWORD` to the password you chose, run the workflow, and copy the `assetlinks.json` it
prints into `public/.well-known/assetlinks.json`. Keep the keystore safe: updates must be signed with it.
If your site is not at the default address, set the repository variable `RIGEL_HOST`.
