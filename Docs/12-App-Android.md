# 12 — App Android (Capacitor)

O ForgeFlow também roda como **app Android de verdade**: o mesmo código do
site (pasta `web/`), empacotado pelo [Capacitor](https://capacitorjs.com) com
partes nativas onde o navegador não alcança. O projeto Android fica em
`native/android` (a pasta `android/` na raiz é a versão Expo antiga, ignorada
pelo git — não use).

## O que o app faz a mais que o site

- **Fim do descanso com a tela bloqueada**: ao sair do app (ou apagar a
  tela) com o descanso correndo, o celular agenda um alarme para o segundo em
  que ele termina. Voltando ao app, o alarme é cancelado e o aviso aparece lá
  dentro, como no site.
- **Lembretes da agenda** (Rotinas › Agenda › Lembrete de treino) como
  notificações do próprio celular, sem depender do servidor.
- **Vibração** pelo motor do celular (no iPhone o site nem vibra).
- **Tela ligada durante o treino** (Configurações › Notificações › Tela
  ligada no treino). No site isso também funciona, pelo Wake Lock do Chrome.
- **Compartilhar** treino, convite e a imagem para Stories pelo menu do
  Android, e **salvar backup/CSV** no Drive ou em Arquivos.
- Ícone, nome, cores e abertura do ForgeFlow; sem barra de navegador e sem o
  problema do "modo computador".

Ainda não: **avisos de amigos com o app fechado** (eles usam Web Push, que o
app Android não tem; precisaria de Firebase Cloud Messaging). Com o app
aberto, mensagens e reações aparecem normalmente.

## Antes da primeira vez

1. **Login nativo com Google (sem abrir navegador)**:
   - No **Google Cloud Console** (no mesmo projeto do login do Supabase), crie
     um **ID do cliente OAuth** do tipo **Android** com o pacote
     `app.forgeflow` e a impressão digital **SHA-1** da chave usada para
     assinar o APK (`~/.android/debug.keystore`).
   - Copie o **ID do cliente da Web** (o mesmo configurado em
     *Supabase › Authentication › Providers › Google*) e coloque no arquivo
     `.env` como `VITE_GOOGLE_WEB_CLIENT_ID`.
   - Sem essa variável (ou em aparelhos sem Google Play Services), o app usa o
     fallback pelo navegador do sistema com `app.forgeflow://auth-callback`
     (mantenha essa URL em *Supabase › Authentication › URL Configuration ›
     Redirect URLs*).
2. **Endereço do site para links**: os links de convite e de treino precisam
   do endereço publicado, que está no arquivo `.env` (o mesmo das chaves do
   Supabase) como `VITE_PUBLIC_URL`. Se o site mudar de endereço, troque ali
   e gere o app de novo. Sem ele, o convite vai só com o @.

Ferramentas (já instaladas neste PC): Node, Java 21 e o Android SDK (vem com
o **Android Studio**).

## Gerar e instalar o APK de teste

```bash
npm run android:sync
```

Isso gera o site (`dist/`) e copia para o projeto Android. Depois:

```bash
cd native/android && ./gradlew assembleDebug
```

(No PowerShell ou no Prompt: `cd native\android` e `.\gradlew assembleDebug`.)

O APK sai em `native/android/app/build/outputs/apk/debug/app-debug.apk`.
Para instalar: mande o arquivo para o celular (Drive, WhatsApp, cabo) e abra;
o Android pede para permitir "instalar apps desta fonte". Ou, com o celular no
cabo e a depuração USB ligada: `adb install -r app-debug.apk`.

Também dá para abrir o projeto no Android Studio (`npm run android:open`) e
apertar ▶ com o celular conectado.

**Toda mudança no site** precisa de `npm run android:sync` e de um APK novo
para aparecer no app (o app carrega os arquivos de dentro dele).

## Publicar o APK no site

O botão **Baixar app** (tela de entrada, aviso em Hoje e Configurações ›
Instalar o app) baixa sempre o arquivo `ForgeFlow.apk` da versão mais recente
em **GitHub › Releases**. O APK não fica no repositório: cada versão tem uns
10 MB e incharia o histórico.

1. Aumente `versionCode` e `versionName` em
   `native/android/app/build.gradle`.
2. Gere o APK de distribuição (sem modo debug):

   ```bash
   npm run android:sync
   cd native/android && ./gradlew assembleRelease
   ```

3. Copie `app/build/outputs/apk/release/app-release.apk` com o nome exato
   `ForgeFlow.apk` e publique (uma vez só, antes: `gh auth login`):

   ```bash
   gh release create v2.1.0 ForgeFlow.apk --title "ForgeFlow 2.1.0"
   ```

   Pelo navegador também dá: GitHub › Releases › **Draft a new release**,
   arraste o `ForgeFlow.apk` e publique.

O nome do arquivo não pode mudar: o endereço do botão (`APK_URL` em
`web/lib/install.ts`) depende dele.

**Assinatura.** Os APKs são assinados com a chave `~/.android/debug.keystore`
deste PC. Guarde uma cópia: sem ela, um APK novo não instala por cima do
antigo, e cada pessoa teria de desinstalar e instalar de novo. A Play Store
não aceita essa chave; trocar para uma definitiva também exige reinstalar uma
vez.

**Regra do Google a partir de 2027.** Em dezembro de 2026, no Brasil, o
bloqueio de apps de desenvolvedor não verificado vale só para as lojas
participantes; baixar direto do site ainda não entra. O Google anunciou que
vai estender a todas as origens, aos poucos, a partir de janeiro de 2027. Aí,
sem registro, cada pessoa precisa liberar "apps de desenvolvedores não
verificados" no celular (espera de 24 h, uma vez). Para evitar isso, há uma
conta gratuita de **distribuição limitada** (até 50 aparelhos, sem
documento), ou a conta completa:
<https://developer.android.com/developer-verification/guides/limited-distribution>.

## Alarme no segundo certo (Android 12+)

O Android só dispara alarmes no horário exato se o app tiver a permissão
"Alarmes e lembretes". Sem ela, o fim do descanso pode chegar alguns segundos
(ou, com o celular parado há muito tempo, minutos) atrasado. O app mostra um
botão **Permitir** em Configurações › Notificações › Fim do descanso quando
ela está desligada.

## Publicar na Play Store

1. Crie uma chave de assinatura (uma vez só; guarde o arquivo e as senhas):
   no Android Studio, **Build › Generate Signed App Bundle** › Create new.
2. Gere o **AAB** (Android App Bundle) assinado pelo mesmo menu.
3. Na Play Console (conta de US$ 25), crie o app, envie o AAB em **Teste
   interno**, adicione seu e-mail como testador e instale pelo link.
4. A cada atualização, aumente `versionCode` (e `versionName`) em
   `native/android/app/build.gradle` antes de gerar o AAB.

Pacote do app: `app.forgeflow` (não mude depois de publicar).
