# Tatame — Build do App Nativo (Android e iOS com Capacitor)

O aplicativo nativo empacota a pasta `web/` usando **Capacitor** (`appId: br.com.tatame.app`, `appName: Tatame`).
No navegador web o `API_BASE_URL` é relativo (`""`). Dentro do app nativo (`web/native.js`), as chamadas `/api/*` apontam automaticamente para `https://tatame.madolio.com.br` (podendo ser sobrescrito em dev via `localStorage.setItem('tatame_api_base', 'https://tatame-homolog.pages.dev')`).

## 1. Sincronizar alterações web para Android/iOS
Sempre que alterar arquivos em `web/`, rode:
```bash
npm run cap:sync
```

## 2. Build Android (.apk de teste via GitHub Actions, ou local)

### Via GitHub Actions (sem precisar de Android Studio local)
O workflow [`.github/workflows/android-apk.yml`](../.github/workflows/android-apk.yml) gera o `app-debug.apk` automaticamente:
1. Acesse no GitHub a aba **Actions → Android APK (Debug)**.
2. O workflow roda automaticamente em pushes/PRs que alterem `web/`, `android/` ou `capacitor.config.json`, ou pode ser disparado manualmente clicando em **Run workflow**.
3. Ao concluir, abra o run e baixe o artifact **`tatame-android-debug-apk`** (`app-debug.apk`) para instalar direto no celular Android.

### Localmente (Android Studio / Gradle)
Pré-requisitos: Java 17+ e Android Studio / Android SDK instalados.

- **Abrir no Android Studio:**
  ```bash
  npm run cap:android
  ```
- **Gerar `.apk` de debug (para testar direto no celular):**
  ```bash
  cd android
  ./gradlew assembleDebug
  # Saída: android/app/build/outputs/apk/debug/app-debug.apk
  ```
- **Gerar `.aab` de release (para publicar na Google Play):**
  ```bash
  cd android
  ./gradlew bundleRelease
  # Saída: android/app/build/outputs/bundle/release/app-release.aab
  ```
  *(Configure a chave de assinatura `keystore` em `android/app/build.gradle` ou via Android Studio → Build → Generate Signed Bundle / APK.)*

## 3. Build iOS (App Store / TestFlight) via macOS ou GitHub Actions
O build iOS exige macOS + Xcode (15+).

- **Em um Mac local:**
  ```bash
  npm run cap:sync
  npx cap open ios
  ```
  No Xcode, selecione o Team da Apple Developer Account e use **Product → Archive** para enviar ao TestFlight / App Store Connect.

- **Via GitHub Actions (`macos-latest`):**
  1. Checkout do repositório + `npm ci` + `npm run cap:sync`.
  2. `cd ios/App && pod install` (se usar CocoaPods) ou `xcodebuild -workspace App.xcworkspace -scheme App -configuration Release archive`.
  3. Exportar `.ipa` com certificado Distribution + Provisioning Profile nos Secrets do GitHub e enviar com `xcrun altool` ou `fastlane pilot`.
