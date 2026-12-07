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
O projeto `ios/App/App.xcodeproj` usa **Swift Package Manager (`CapApp-SPM`)** (não precisa de CocoaPods) e exige macOS + Xcode 15+.

### Em um Mac local
```bash
npm run cap:sync
npx cap open ios
```
No Xcode, selecione o Team da Apple Developer Account em *Signing & Capabilities* e use **Product → Archive** para enviar ao TestFlight / App Store Connect.

### Via GitHub Actions (`macos-latest`)
O workflow [`.github/workflows/ios-build.yml`](../.github/workflows/ios-build.yml) roda automaticamente em pushes/PRs em `ios/`, `web/` ou `capacitor.config.json`, ou manualmente via **Actions → iOS Build (Simulator & IPA) → Run workflow**:
- **Sem secrets Apple cadastrados (modo padrão de CI):** compila o app sem assinatura para o iOS Simulator e publica o artifact **`tatame-ios-simulator-app`** (`App.app`) para validar a compilação.
- **Com secrets Apple cadastrados (gera `.ipa` assinado):** cadastre em *Settings → Secrets and variables → Actions*:
  - `APPLE_CERT_P12_BASE64`: certificado Apple Distribution (`.p12`) codificado em base64.
  - `APPLE_CERT_PASSWORD`: senha do certificado `.p12`.
  - `APPLE_PROVISIONING_PROFILE_BASE64`: Provisioning Profile (`.mobileprovision`) para `br.com.tatame.app` em base64.
  - `APPLE_TEAM_ID`: Team ID da conta Apple Developer.
  - `APPLE_EXPORT_METHOD` *(opcional)*: `app-store-connect` (padrão), `ad-hoc` ou `development`.
  - O workflow gera e publica o artifact **`tatame-ios-ipa`** (`*.ipa`).

## Pix do aluno: demonstração x produção
- Não há integração com provedor de Pix. O Pix do aluno só existe como **simulação**, ligada por `TATAME_PIX_SANDBOX=1`.
- **Demo local** (`npm run demo`): já vem ligada.
- **Homologação** (`tatame-homolog`): para ver a simulação, defina `TATAME_PIX_SANDBOX=1` nas variáveis do projeto no painel da Cloudflare (dados de teste).
- **Produção**: nunca defina essa variável. Sem ela o Portal mostra "Pix indisponível no momento", o servidor recusa a baixa simulada e a baixa manual da equipe segue funcionando. A simulação também se desliga sozinha se houver `PIX_API_KEY`, `BILLING_API_KEY` ou `BILLING_SECRET_KEY` no ambiente.
- Toda baixa simulada fica marcada (referência `SIMULACAO-<cobrança>`, etiqueta "Simulação" no Financeiro, no Portal e no recibo), e repetir a simulação não cria nova baixa nem novo recibo.
