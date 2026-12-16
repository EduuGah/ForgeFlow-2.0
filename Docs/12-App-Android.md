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

1. **Supabase › Authentication › URL Configuration › Redirect URLs**: adicione
   `app.forgeflow://auth-callback`. É para onde o Google devolve o login
   dentro do app (o login abre no navegador do sistema, porque o Google não
   aceita login dentro de apps).
2. **Endereço do site para links**: os links de convite e de treino precisam
   do endereço publicado. No arquivo `.env` (o mesmo das chaves do Supabase),
   adicione `VITE_PUBLIC_URL=https://SEU-ENDERECO` antes de gerar o app. Sem
   ele, o convite vai só com o @.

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
