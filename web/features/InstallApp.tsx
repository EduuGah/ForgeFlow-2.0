import { useState, useSyncExternalStore } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { useStoreValue } from '../store';
import {
  APK_URL,
  canPromptInstall,
  detectBrowser,
  installSteps,
  isAndroid,
  isInstalled,
  promptInstall,
  subscribeInstall,
} from '../lib/install';
import { haptic } from '../lib/haptics';
import { isNativeApp } from '../lib/native';
import { Button, ButtonLink, IconButton } from '../ui/Button';
import { Sheet, useToast } from '../ui/Overlay';

const DISMISSED_KEY = 'forgeflow_install_dismissed';

export function useInstallState() {
  const canPrompt = useSyncExternalStore(
    subscribeInstall,
    canPromptInstall,
    canPromptInstall,
  );
  const browser = detectBrowser(navigator.userAgent);
  return {
    installed: isInstalled(),
    canPrompt,
    browser,
    android: isAndroid(navigator.userAgent),
    /** Anywhere but iPhone, and not inside the app itself. */
    offersApk: !isNativeApp && browser !== 'ios',
  };
}

function isPhone() {
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
}

function Steps({ items }: { items: string[] }) {
  return (
    <ol className="space-y-3">
      {items.map((step, index) => (
        <li key={step} className="flex gap-3">
          <span className="text-footnote grid size-7 shrink-0 place-items-center rounded-full bg-brand-soft font-bold text-brand-ink">
            {index + 1}
          </span>
          <span className="text-body pt-0.5">{step}</span>
        </li>
      ))}
    </ol>
  );
}

/** The real Android app: the download and what Android asks on the way. */
function ApkSection({ android }: { android: boolean }) {
  const guest = useStoreValue(
    (state) => state.currentUser === null && state.history.length > 0,
  );
  return (
    <section aria-labelledby="install-apk">
      <h3 id="install-apk" className="text-headline font-semibold">
        App para Android
      </h3>
      <p className="text-callout mt-1 mb-3.5 text-ink-2">
        Avisa o fim do descanso com a tela bloqueada, vibra e abre sem a barra
        do navegador.
      </p>
      <ButtonLink
        href={APK_URL}
        size="lg"
        block
        icon={Download}
        variant={android ? 'primary' : 'secondary'}
        rel="noopener"
      >
        Baixar o app (APK)
      </ButtonLink>
      <div className="mt-4">
        <Steps
          items={[
            android
              ? 'Abra o arquivo ForgeFlow.apk quando terminar de baixar.'
              : 'Baixe pelo celular, ou mande o arquivo para ele, e abra.',
            'Se o Android perguntar, permita instalar apps desta fonte.',
            guest
              ? 'Antes de trocar, entre com o Google aqui no site: assim seus treinos vão para o app.'
              : 'Entre com a mesma conta Google para ver seus treinos.',
          ]}
        />
      </div>
      <p className="text-footnote mt-3 text-ink-3">
        O app não se atualiza sozinho: para ter a versão nova, baixe de novo por
        aqui e instale por cima.
      </p>
    </section>
  );
}

/** The site as an app: the browser's dialog when it has one, else the steps. */
function PwaSection({
  secondary,
  onClose,
}: {
  secondary: boolean;
  onClose: () => void;
}) {
  const { canPrompt, browser } = useInstallState();
  const toast = useToast();
  return (
    <section aria-label="Instalar pelo navegador">
      {secondary && (
        <>
          <h3 className="text-headline font-semibold">Ou instale o site</h3>
          <p className="text-callout mt-1 mb-3.5 text-ink-2">
            Atualiza sozinho e avisa das mensagens de amigos mesmo fechado.
          </p>
        </>
      )}
      {canPrompt ? (
        <Button
          size="lg"
          block
          icon={Smartphone}
          variant={secondary ? 'secondary' : 'primary'}
          onClick={async () => {
            const accepted = await promptInstall();
            onClose();
            if (accepted) {
              haptic('success');
              toast({ tone: 'success', title: 'App instalado' });
            }
          }}
        >
          Instalar agora
        </Button>
      ) : (
        <Steps items={installSteps(browser)} />
      )}
    </section>
  );
}

/** Both ways to install; on Android the real app comes first. */
export function InstallSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { installed, android, offersApk } = useInstallState();
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Instalar o ForgeFlow"
      description={
        android
          ? undefined
          : 'Fica na tela inicial, abre sem a barra do navegador, funciona offline e recebe notificações.'
      }
    >
      <div className="space-y-5">
        {android && <ApkSection android />}
        {android && !installed && <hr className="border-line" />}
        {!installed && <PwaSection secondary={android} onClose={onClose} />}
        {offersApk && !android && (
          <>
            {!installed && <hr className="border-line" />}
            <ApkSection android={false} />
          </>
        )}
      </div>
    </Sheet>
  );
}

/** A small card on Home for phones where the app isn't installed yet. */
export function InstallBanner() {
  const { installed, canPrompt, android } = useInstallState();
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(DISMISSED_KEY) === '1';
    } catch {
      return false;
    }
  });
  if (isNativeApp || installed || dismissed || !(isPhone() || canPrompt))
    return null;

  const dismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISSED_KEY, '1');
    } catch {
      // Shows again next time; harmless.
    }
  };

  return (
    <>
      <div className="flex items-center gap-3 rounded-lg border border-line bg-surface p-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-soft text-brand-ink">
          <Smartphone size={20} aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="text-callout block font-semibold">
            Instale o ForgeFlow
          </span>
          <span className="text-footnote block text-ink-2">
            {android
              ? 'App para Android ou atalho na tela inicial.'
              : 'Na tela inicial e com notificações.'}
          </span>
        </span>
        <Button size="sm" onClick={() => setOpen(true)}>
          Instalar
        </Button>
        <IconButton
          icon={X}
          label="Dispensar"
          size="sm"
          onClick={dismiss}
          className="-mr-1"
        />
      </div>
      <InstallSheet open={open} onClose={() => setOpen(false)} />
    </>
  );
}
