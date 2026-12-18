import { useEffect, useState } from 'react';
import {
  Bell,
  BookOpen,
  Check,
  CloudCog,
  Download,
  Droplet,
  FileText,
  FileUp,
  ImageDown,
  Info,
  LogOut,
  Smartphone,
  Trash2,
  UserRound,
  UserX,
  Utensils,
  Volume2,
  Sheet as SheetIcon,
} from 'lucide-react';
import { actions, useAppStore } from '../store';
import {
  formatNumber,
  formatRelativeDay,
  formatTime,
  formatWeight,
} from '../lib/format';
import { RECORD_LABELS } from '../lib/training';
import type { NotificationPrefs } from '../lib/types';
import { tutorial } from '../lib/tutorial';
import {
  EXERCISE_PHOTOS_MB,
  countOfflinePhotos,
  downloadOfflinePhotos,
  offlinePhotosSupported,
} from '../lib/offlineMedia';
import { ACCENTS, useTheme, type ThemePreference } from '../lib/theme';
import { workoutsToCsv } from '../lib/exportCsv';
import { setKeepAwake, useKeepAwake } from '../lib/keepAwake';
import {
  exactAlarmsAllowed,
  isNativeApp,
  nativeShareFile,
  openExactAlarmSettings,
} from '../lib/native';
import {
  REST_SOUNDS,
  REST_VIBRATIONS,
  playRestSound,
  primeRestSound,
  setRestAlertPrefs,
  useRestAlertPrefs,
  vibrateRestEnd,
} from '../lib/restAlert';
import { useNavigation } from '../navigation/Navigator';
import { GoogleButton, useGoogleSignIn } from '../features/GoogleSignIn';
import { InstallSheet, useInstallState } from '../features/InstallApp';
import { PushSetup } from '../features/PushSetup';
import { unregisterPush } from '../features/pushRegistration';
import { Button, IconButton } from '../ui/Button';
import { Medal } from '../ui/Feedback';
import { NumberField, SegmentedControl, Switch } from '../ui/Form';
import { GroupLabel, ListGroup, ListRow, StackHeader } from '../ui/Layout';
import { Sheet, useConfirm, useToast } from '../ui/Overlay';
import { cx } from '../ui/core';

const NOTIFICATION_ROWS: {
  key: keyof NotificationPrefs;
  label: string;
  description: string;
}[] = [
  {
    key: 'friendAlerts',
    label: 'Amigos',
    description: 'Mensagens, pedidos de amizade e rotinas recebidas',
  },
  {
    key: 'restTimerAlerts',
    label: 'Fim do descanso',
    description: 'Vibração e aviso quando o descanso termina',
  },
  {
    key: 'workoutProgress',
    label: 'Treino em andamento',
    description: 'Progresso do treino na notificação quando você sai do app',
  },
];

export function SettingsScreen() {
  const store = useAppStore();
  const {
    currentUser,
    hydrationTargetMl,
    nutritionTargetKcal,
    syncStatus,
    lastSyncedAt,
  } = store;
  const { pop, push } = useNavigation();
  const confirm = useConfirm();
  const toast = useToast();
  const [sheet, setSheet] = useState<
    'notifications' | 'hydration' | 'nutrition' | 'report' | null
  >(null);
  const { signIn, signingIn } = useGoogleSignIn();
  const { installed, offersApk } = useInstallState();
  const [installOpen, setInstallOpen] = useState(false);

  const signOut = async () => {
    const ok = await confirm({
      title: 'Sair da conta?',
      message:
        'Seus dados continuam salvos na nuvem e voltam quando você entrar de novo.',
      confirmLabel: 'Sair',
      tone: 'danger',
      icon: LogOut,
    });
    if (!ok) return;
    try {
      await unregisterPush();
      await actions.logout();
    } catch {
      toast({
        tone: 'error',
        title: 'Não foi possível sair. Tente novamente.',
      });
    }
  };

  const [deleting, setDeleting] = useState(false);

  const deletionError = (error: unknown) => {
    const code = (error as { code?: string })?.code;
    toast({
      tone: 'error',
      title: !navigator.onLine
        ? 'Sem conexão: nada foi apagado'
        : code === 'PGRST202'
          ? 'Falta atualizar o banco: rode o supabase-schema.sql no Supabase'
          : 'Não foi possível apagar. Nada foi alterado.',
    });
  };

  const deleteData = async () => {
    const ok = await confirm({
      title: 'Apagar todos os seus dados?',
      message: currentUser
        ? 'Treinos, rotinas, recordes, metas, medidas, hidratação e nutrição serão apagados deste aparelho e da nuvem. Sua conta, seu @ e seus amigos continuam. Não dá para desfazer: se quiser uma cópia, exporte o backup antes.'
        : 'Tudo o que está salvo neste aparelho será apagado. Não dá para desfazer: se quiser uma cópia, exporte o backup antes.',
      confirmLabel: 'Apagar tudo',
      tone: 'danger',
      icon: Trash2,
    });
    if (!ok) return;
    setDeleting(true);
    try {
      await actions.deleteAllData();
      toast({ tone: 'success', title: 'Dados apagados' });
    } catch (error) {
      deletionError(error);
    } finally {
      setDeleting(false);
    }
  };

  const deleteAccount = async () => {
    const ok =
      (await confirm({
        title: 'Excluir sua conta?',
        message:
          'Apaga seus treinos e dados, seu @, suas amizades e o login. Seus amigos deixam de te ver. Se quiser uma cópia, exporte o backup antes.',
        confirmLabel: 'Continuar',
        tone: 'danger',
        icon: UserX,
      })) &&
      (await confirm({
        title: 'Tem certeza?',
        message:
          'Esta é a última confirmação. A conta não pode ser recuperada depois.',
        confirmLabel: 'Excluir conta',
        tone: 'danger',
        icon: UserX,
      }));
    if (!ok) return;
    setDeleting(true);
    try {
      await actions.deleteAccount();
      toast({ tone: 'success', title: 'Conta excluída' });
    } catch (error) {
      deletionError(error);
      setDeleting(false);
    }
  };

  /** Inside the app the share sheet saves the file (Drive, Files) or sends it. */
  const saveInApp = async (blob: Blob, fileName: string) => {
    try {
      await nativeShareFile(blob, fileName);
    } catch {
      toast({ tone: 'error', title: 'Não foi possível salvar o arquivo' });
    }
  };

  const exportBackup = () => {
    const data = {
      profile: store.userProfile,
      history: store.history,
      templates: store.templates,
      folders: store.folders,
      gyms: store.gyms,
      prs: store.prs,
      goals: store.goals,
      hydrationLogs: store.hydrationLogs,
      meals: store.meals,
      measurements: store.measurements,
      customExercises: store.customExercises,
      exportedAt: new Date().toISOString(),
      version: 'ForgeFlow-2.0-web',
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: 'application/json',
    });
    const fileName = `forgeflow-backup-${new Date().toISOString().slice(0, 10)}.json`;
    if (isNativeApp) {
      void saveInApp(blob, fileName);
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast({
      tone: 'success',
      title: 'Backup baixado',
      description: link.download,
    });
  };

  const exportCsv = () => {
    const blob = new Blob([workoutsToCsv(store.history)], {
      type: 'text/csv;charset=utf-8',
    });
    const fileName = `forgeflow-treinos-${new Date().toISOString().slice(0, 10)}.csv`;
    if (isNativeApp) {
      void saveInApp(blob, fileName);
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast({
      tone: 'success',
      title: 'Planilha baixada',
      description: `${store.history.length} ${store.history.length === 1 ? 'treino' : 'treinos'} em ${link.download}`,
    });
  };

  const syncLabel = !currentUser
    ? 'Desativada'
    : syncStatus === 'syncing'
      ? 'Sincronizando…'
      : syncStatus === 'error'
        ? 'Falhou'
        : lastSyncedAt
          ? `${formatRelativeDay(lastSyncedAt)}, ${formatTime(lastSyncedAt)}`
          : 'Pendente';

  return (
    <>
      <StackHeader title="Configurações" onBack={pop} />
      <div className="app-column pb-6">
        <GroupLabel>Aparência</GroupLabel>
        <ThemePicker />
        <AccentPicker />

        <GroupLabel>Conta</GroupLabel>
        {!currentUser && (
          <div className="mx-4 mb-3 rounded-lg border border-line bg-surface p-4">
            <p className="text-callout mb-3 text-ink-2">
              Entre para sincronizar seus treinos entre aparelhos e manter um
              backup na nuvem.
            </p>
            <GoogleButton onClick={signIn} loading={signingIn} />
          </div>
        )}
        <ListGroup>
          <ListRow
            icon={UserRound}
            title="Editar perfil"
            onClick={() => push({ name: 'editProfile' })}
          />
          {currentUser && (
            <ListRow
              icon={CloudCog}
              title="Sincronização"
              subtitle={currentUser.email ?? undefined}
              value={syncLabel}
              onClick={actions.retrySync}
            />
          )}
        </ListGroup>

        <GroupLabel>Seus dados</GroupLabel>
        <ListGroup>
          <ListRow
            icon={FileUp}
            title="Importar histórico (CSV)"
            subtitle="Treinos e medidas exportados de outro app"
            onClick={() => push({ name: 'import' })}
          />
          <OfflinePhotosRow />
          <ListRow
            icon={FileText}
            title="Relatório consolidado"
            onClick={() => setSheet('report')}
          />
          <ListRow
            icon={Download}
            title="Exportar backup (JSON)"
            subtitle="Treinos, rotinas, recordes, metas, medidas e diário"
            onClick={exportBackup}
          />
          <ListRow
            icon={SheetIcon}
            title="Exportar treinos (CSV)"
            subtitle="Planilha com cada série; abre no Excel e importa no Hevy"
            onClick={exportCsv}
          />
        </ListGroup>

        <GroupLabel>Preferências</GroupLabel>
        <ListGroup>
          <ListRow
            icon={Bell}
            title="Notificações"
            onClick={() => setSheet('notifications')}
          />
          <ListRow
            icon={Droplet}
            title="Meta de água"
            value={`${formatNumber(hydrationTargetMl / 1000)} L`}
            onClick={() => setSheet('hydration')}
          />
          <ListRow
            icon={Utensils}
            title="Metas de nutrição"
            value={`${formatNumber(nutritionTargetKcal, 0)} kcal`}
            onClick={() => setSheet('nutrition')}
          />
        </ListGroup>

        <GroupLabel>Sobre</GroupLabel>
        <ListGroup>
          <ListRow
            icon={BookOpen}
            title="Ver tutorial"
            onClick={tutorial.show}
          />
          {!isNativeApp && (!installed || offersApk) && (
            <ListRow
              icon={Smartphone}
              title={installed ? 'App para Android' : 'Instalar o app'}
              subtitle={
                installed
                  ? 'Baixar o APK'
                  : offersApk
                    ? 'Baixar o APK ou instalar pelo navegador'
                    : 'Tela inicial, offline e notificações'
              }
              onClick={() => setInstallOpen(true)}
            />
          )}
          <ListRow icon={Info} title="ForgeFlow" value="2.0" />
        </ListGroup>

        <GroupLabel>Excluir dados</GroupLabel>
        <ListGroup>
          <ListRow
            icon={Trash2}
            tone="danger"
            title="Apagar meus dados"
            subtitle={
              currentUser
                ? 'Treinos, rotinas, recordes e diário, aqui e na nuvem'
                : 'Tudo o que está salvo neste aparelho'
            }
            disabled={deleting}
            onClick={deleteData}
          />
          {currentUser && (
            <ListRow
              icon={UserX}
              tone="danger"
              title="Excluir minha conta"
              subtitle="Também apaga seu @, seus amigos e o login"
              disabled={deleting}
              onClick={deleteAccount}
            />
          )}
        </ListGroup>

        {currentUser && (
          <div className="mt-8 px-4">
            <Button variant="danger-ghost" size="lg" block onClick={signOut}>
              Sair
            </Button>
          </div>
        )}
      </div>

      <InstallSheet open={installOpen} onClose={() => setInstallOpen(false)} />
      <NotificationsSheet
        open={sheet === 'notifications'}
        onClose={() => setSheet(null)}
      />
      <HydrationTargetSheet
        open={sheet === 'hydration'}
        onClose={() => setSheet(null)}
      />
      <NutritionTargetSheet
        open={sheet === 'nutrition'}
        onClose={() => setSheet(null)}
      />
      <ReportSheet
        open={sheet === 'report'}
        onClose={() => setSheet(null)}
        onExport={exportBackup}
      />
    </>
  );
}

/** Downloads every exercise photo so the demos work without internet. */
function OfflinePhotosRow() {
  const toast = useToast();
  const [counts, setCounts] = useState<{ cached: number; total: number }>();
  const [progress, setProgress] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    void countOfflinePhotos().then((result) => {
      if (alive) setCounts(result);
    });
    return () => {
      alive = false;
    };
  }, []);

  if (!offlinePhotosSupported()) return null;
  const complete = counts !== undefined && counts.cached >= counts.total;

  const download = async () => {
    setProgress(0);
    try {
      await downloadOfflinePhotos((done, total) =>
        setProgress(Math.round((done / total) * 100)),
      );
      setCounts(await countOfflinePhotos());
      toast({ tone: 'success', title: 'Fotos disponíveis offline' });
    } catch {
      toast({
        tone: 'error',
        title: 'Não foi possível baixar as fotos',
        description: 'Confira a conexão e tente de novo.',
      });
    } finally {
      setProgress(null);
    }
  };

  return (
    <ListRow
      icon={ImageDown}
      title="Fotos dos exercícios offline"
      subtitle={
        progress !== null
          ? `Baixando… ${progress}%`
          : complete
            ? 'Todas salvas neste aparelho'
            : `Baixe para ver as demonstrações sem internet (${formatNumber(EXERCISE_PHOTOS_MB)} MB)`
      }
      value={complete ? '✓' : undefined}
      onClick={
        complete || progress !== null ? undefined : () => void download()
      }
    />
  );
}

const THEMES: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'Sistema' },
  { value: 'light', label: 'Claro' },
  { value: 'dark', label: 'Escuro' },
];

/** Three miniature screens; the selected one gets the ember outline. */
/** Accent color swatches and the pure-black option for dark mode. */
function AccentPicker() {
  const { accent, black, resolved, setAccent, setBlack } = useTheme();
  return (
    <div className="mx-4 mt-4 rounded-lg border border-line bg-surface p-4">
      <p className="text-footnote mb-3 font-medium text-ink-2">
        Cor de destaque
      </p>
      <div
        role="radiogroup"
        aria-label="Cor de destaque"
        className="flex flex-wrap gap-3"
      >
        {ACCENTS.map((option) => {
          const selected = accent === option.value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={option.label}
              title={option.label}
              onClick={() => setAccent(option.value)}
              className={cx(
                'pressable grid size-11 place-items-center rounded-full ring-offset-2 ring-offset-surface transition-shadow',
                selected && 'ring-2 ring-ink',
              )}
              style={{ background: option.color }}
            >
              {selected && (
                <Check
                  size={18}
                  strokeWidth={3}
                  className="text-black/80"
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}
      </div>
      <p className="text-caption mt-2 text-ink-3">
        {ACCENTS.find((option) => option.value === accent)?.label}
      </p>
      <div className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-3">
        <span className="min-w-0">
          <span className="text-body block">Fundo preto</span>
          <span className="text-footnote block text-ink-2">
            {resolved === 'dark'
              ? 'Preto total no modo escuro (economiza bateria em telas OLED)'
              : 'Vale quando o app está no modo escuro'}
          </span>
        </span>
        <Switch
          label="Fundo preto no modo escuro"
          checked={black}
          onChange={setBlack}
        />
      </div>
    </div>
  );
}

function ThemePicker() {
  const { preference, setPreference } = useTheme();
  return (
    <div
      role="radiogroup"
      aria-label="Tema do app"
      className="mx-4 grid grid-cols-3 gap-3"
    >
      {THEMES.map((theme) => {
        const selected = preference === theme.value;
        return (
          <button
            key={theme.value}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => setPreference(theme.value)}
            className={cx(
              'pressable flex flex-col items-center gap-2 rounded-lg border bg-surface p-2.5 pb-3 transition-colors',
              selected ? 'border-brand ring-1 ring-brand' : 'border-line',
            )}
          >
            <ThemePreview theme={theme.value} />
            <span className="text-callout flex items-center gap-1 font-semibold">
              {selected && (
                <Check
                  size={14}
                  strokeWidth={3}
                  className="text-brand-ink"
                  aria-hidden="true"
                />
              )}
              {theme.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function ThemePreview({ theme }: { theme: ThemePreference }) {
  const half = (mode: 'light' | 'dark') => {
    const dark = mode === 'dark';
    return (
      <span
        className="flex h-full flex-1 flex-col gap-1 p-1.5"
        style={{ background: dark ? '#0d0f12' : '#f3f4f6' }}
      >
        <span
          className="h-1.5 w-2/3 rounded-full"
          style={{ background: dark ? '#f2f4f7' : '#12151a', opacity: 0.8 }}
        />
        <span
          className="flex-1 rounded-sm"
          style={{ background: dark ? '#1f232a' : '#ffffff' }}
        />
        <span
          className="h-2 w-1/2 rounded-sm"
          style={{ background: 'var(--color-brand)' }}
        />
      </span>
    );
  };
  return (
    <span
      aria-hidden="true"
      className="flex h-16 w-full overflow-hidden rounded-md border border-line"
    >
      {theme === 'system' ? (
        <>
          {half('light')}
          {half('dark')}
        </>
      ) : (
        half(theme)
      )}
    </span>
  );
}

function NotificationsSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { notificationPrefs } = useAppStore();
  return (
    <Sheet open={open} onClose={onClose} title="Notificações">
      <PushSetup className="mb-2" />
      <ul className="divide-y divide-line" role="list">
        {NOTIFICATION_ROWS.map((row) => (
          <li key={row.key} className="flex items-center gap-4 py-3.5">
            <div className="min-w-0 flex-1">
              <p className="text-body">{row.label}</p>
              <p className="text-footnote text-ink-2">{row.description}</p>
            </div>
            <Switch
              label={row.label}
              checked={notificationPrefs[row.key]}
              onChange={(checked) =>
                actions.updateNotificationPrefs({ [row.key]: checked })
              }
            />
          </li>
        ))}
      </ul>
      {notificationPrefs.restTimerAlerts && <RestAlertSettings />}
      <KeepAwakeRow />
    </Sheet>
  );
}

/** The screen on during workouts (per device). */
function KeepAwakeRow() {
  const keepAwake = useKeepAwake();
  return (
    <div className="mt-2 flex items-center gap-4 border-t border-line py-3.5">
      <div className="min-w-0 flex-1">
        <p className="text-body">Tela ligada no treino</p>
        <p className="text-footnote text-ink-2">
          A tela não apaga enquanto um treino está em andamento
        </p>
      </div>
      <Switch
        label="Tela ligada no treino"
        checked={keepAwake}
        onChange={setKeepAwake}
      />
    </div>
  );
}

/**
 * Android 12+ keeps alarms loose unless "Alarmes e lembretes" is allowed:
 * the rest alarm could arrive a little late with the screen off.
 */
function ExactAlarmRow() {
  const [allowed, setAllowed] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    void exactAlarmsAllowed()
      .then((value) => alive && setAllowed(value))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  if (allowed !== false) return null;
  return (
    <div className="flex items-center gap-4">
      <div className="min-w-0 flex-1">
        <p className="text-body">Alarme no segundo certo</p>
        <p className="text-footnote text-ink-2">
          Permita “Alarmes e lembretes” para o fim do descanso não atrasar com a
          tela apagada
        </p>
      </div>
      <Button
        size="sm"
        variant="secondary"
        onClick={() =>
          void openExactAlarmSettings()
            .then(setAllowed)
            .catch(() => undefined)
        }
      >
        Permitir
      </Button>
    </div>
  );
}

/** How the end of the rest sounds and vibrates on this device. */
function RestAlertSettings() {
  const prefs = useRestAlertPrefs();
  return (
    <section
      aria-labelledby="rest-alert-title"
      className="mt-2 space-y-3 rounded-lg bg-raised p-3"
    >
      <h3 id="rest-alert-title" className="text-callout font-semibold">
        Fim do descanso neste aparelho
      </h3>
      <div>
        <p className="text-footnote mb-1.5 text-ink-2">Som</p>
        <div className="flex items-center gap-2">
          <SegmentedControl
            label="Som do fim do descanso"
            value={prefs.sound}
            onChange={(sound) => {
              setRestAlertPrefs({ sound });
              playRestSound(sound);
            }}
            options={REST_SOUNDS}
            className="flex-1"
          />
          <IconButton
            icon={Volume2}
            label="Ouvir o som"
            size="sm"
            disabled={prefs.sound === 'off'}
            onClick={() => playRestSound(prefs.sound)}
          />
        </div>
      </div>
      <div>
        <p className="text-footnote mb-1.5 text-ink-2">Vibração</p>
        <SegmentedControl
          label="Vibração do fim do descanso"
          value={prefs.vibration}
          onChange={(vibration) => {
            setRestAlertPrefs({ vibration });
            vibrateRestEnd(vibration);
          }}
          options={REST_VIBRATIONS}
        />
      </div>
      <div className="flex items-center gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-body">Contagem 3, 2, 1</p>
          <p className="text-footnote text-ink-2">
            Um toque curto em cada um dos últimos 3 segundos
          </p>
        </div>
        <Switch
          label="Contagem 3, 2, 1"
          checked={prefs.countdown}
          onChange={(countdown) => {
            setRestAlertPrefs({ countdown });
            if (countdown) primeRestSound();
          }}
        />
      </div>
      {isNativeApp && <ExactAlarmRow />}
    </section>
  );
}

export function HydrationTargetSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { hydrationTargetMl } = useAppStore();
  const toast = useToast();
  const [value, setValue] = useState(hydrationTargetMl);
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) setValue(hydrationTargetMl);
  }
  const valid = value >= 500 && value <= 10000;
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Meta diária de água"
      description="Uma referência comum é 35 ml por kg de peso corporal."
      footer={
        <Button
          size="lg"
          block
          disabled={!valid}
          onClick={() => {
            actions.setHydrationTarget(value);
            toast({ tone: 'success', title: 'Meta de água atualizada' });
            onClose();
          }}
        >
          Salvar meta
        </Button>
      }
    >
      <NumberField
        label="Meta"
        suffix="ml"
        value={value}
        max={10000}
        onValueChange={setValue}
        hint={valid ? undefined : 'Informe entre 500 e 10.000 ml.'}
      />
    </Sheet>
  );
}

export function NutritionTargetSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const store = useAppStore();
  const toast = useToast();
  const [targets, setTargets] = useState({
    kcal: store.nutritionTargetKcal,
    protein: store.nutritionTargetProtein,
    carbs: store.nutritionTargetCarbs,
    fat: store.nutritionTargetFat,
  });
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) {
      setTargets({
        kcal: store.nutritionTargetKcal,
        protein: store.nutritionTargetProtein,
        carbs: store.nutritionTargetCarbs,
        fat: store.nutritionTargetFat,
      });
    }
  }
  const macroKcal = targets.protein * 4 + targets.carbs * 4 + targets.fat * 9;
  const valid = targets.kcal >= 800;
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Metas de nutrição"
      footer={
        <Button
          size="lg"
          block
          disabled={!valid}
          onClick={() => {
            actions.setNutritionTargets(targets);
            toast({ tone: 'success', title: 'Metas de nutrição atualizadas' });
            onClose();
          }}
        >
          Salvar metas
        </Button>
      }
    >
      <div className="space-y-4">
        <NumberField
          label="Calorias"
          suffix="kcal"
          value={targets.kcal}
          max={10000}
          onValueChange={(kcal) => setTargets((t) => ({ ...t, kcal }))}
        />
        <div className="grid grid-cols-3 gap-3">
          <NumberField
            label="Proteína"
            suffix="g"
            value={targets.protein}
            max={1000}
            onValueChange={(protein) => setTargets((t) => ({ ...t, protein }))}
          />
          <NumberField
            label="Carbos"
            suffix="g"
            value={targets.carbs}
            max={1500}
            onValueChange={(carbs) => setTargets((t) => ({ ...t, carbs }))}
          />
          <NumberField
            label="Gordura"
            suffix="g"
            value={targets.fat}
            max={500}
            onValueChange={(fat) => setTargets((t) => ({ ...t, fat }))}
          />
        </div>
        <p className="text-footnote text-ink-3">
          Os macros somam {formatNumber(macroKcal, 0)} kcal (
          {formatNumber(targets.kcal - macroKcal, 0)} kcal de diferença da
          meta).
        </p>
      </div>
    </Sheet>
  );
}

function ReportSheet({
  open,
  onClose,
  onExport,
}: {
  open: boolean;
  onClose: () => void;
  onExport: () => void;
}) {
  const { history, prs, goals, userProfile } = useAppStore();
  const volume = history.reduce(
    (total, workout) => total + workout.totalVolumeKg,
    0,
  );
  const minutes = history.reduce(
    (total, workout) => total + workout.durationMinutes,
    0,
  );
  const rows = [
    { label: 'Treinos concluídos', value: formatNumber(history.length, 0) },
    {
      label: 'Tempo total treinando',
      value: `${formatNumber(minutes / 60)} h`,
    },
    { label: 'Volume total', value: `${formatWeight(volume)} kg` },
    { label: 'Recordes pessoais', value: formatNumber(prs.length, 0) },
    {
      label: 'Metas em andamento',
      value: formatNumber(
        goals.filter((goal) => goal.status === 'active').length,
        0,
      ),
    },
    {
      label: 'Metas concluídas',
      value: formatNumber(
        goals.filter((goal) => goal.status === 'completed').length,
        0,
      ),
    },
  ];
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Relatório consolidado"
      description={userProfile.name}
      footer={
        <Button
          size="lg"
          variant="secondary"
          block
          icon={Download}
          onClick={onExport}
        >
          Baixar backup completo
        </Button>
      }
    >
      <dl className="divide-y divide-line">
        {rows.map((row) => (
          <div
            key={row.label}
            className="flex items-center justify-between gap-3 py-3"
          >
            <dt className="text-body text-ink-2">{row.label}</dt>
            <dd className="text-headline font-semibold tabular">{row.value}</dd>
          </div>
        ))}
      </dl>
      {prs.length > 0 && (
        <>
          <h3 className="text-headline mt-5 mb-2 font-semibold">Recordes</h3>
          <ul className="divide-y divide-line" role="list">
            {prs.map((record) => (
              <li key={record.id} className="flex items-center gap-3 py-2.5">
                <Medal size={18} />
                <span className="min-w-0 flex-1">
                  <span className="text-callout block truncate">
                    {record.exerciseName}
                  </span>
                  <span className="text-caption text-ink-3">
                    {RECORD_LABELS[record.type]}
                  </span>
                </span>
                <span className="text-callout font-semibold tabular">
                  {formatWeight(record.value)} kg
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Sheet>
  );
}
