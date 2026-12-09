import { useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import {
  PressableFeedback,
  Skeleton,
  Typography,
  useToast,
} from 'heroui-native';
import { Check, Lock, Pencil, Plus, XCircle } from 'lucide-react-native';
import {
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  BackHandler,
  Pressable,
  ScrollView,
  TextInput,
  View,
  type TextInputInstance,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTvFocus, tvFocusRing } from '@/hooks/use-tv-focus';
import { avatarSource } from '@/lib/avatars';
import {
  feedSectionsQuery,
  prefetchDiscover,
  prefetchFeed,
  prefetchHome,
  warmProfileFeed,
} from '@/lib/home-feed';
import { prefetchLibrary } from '@/lib/library';
import type { FeedSectionsResponse } from '@/lib/api';
import {
  type Profile,
  confirmProfilePinReset,
  listProfiles,
  loadActiveProfile,
  requestProfilePinReset,
  setActiveProfile,
  verifyProfilePin,
  verifyProfilePinResetCode,
} from '@/lib/profiles';
import { COLORS } from '@/lib/theme';

const AVATAR = 104;
// Avatares circulares (`rounded-full` en la web). Lo usan la tarjeta real, el
// botón de agregar y el skeleton de carga para que todos tengan la misma forma.
const AVATAR_RADIUS = AVATAR / 2;
// Alto fijo del área del nombre: nombre (body-sm, lineHeight 24) + gap 3 +
// candado 12. Reservarlo en TODAS las tarjetas (con o sin PIN) y en el skeleton
// hace que la grilla sea uniforme y no salte al cargar.
const NAME_AREA_H = 39;

export default function ProfilesScreen() {
  const { manage } = useLocalSearchParams<{ manage?: string }>();
  const queryClient = useQueryClient();
  const { t, i18n } = useTranslation();
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [max, setMax] = useState(5);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(manage === '1');
  const [pinFor, setPinFor] = useState<Profile | null>(null);
  const pinWarmupRef = useRef<{
    profileId: string;
    promise: Promise<FeedSectionsResponse | null>;
    /** Feed ya resuelto: permite sembrar la cache antes de navegar. */
    feed?: FeedSectionsResponse | null;
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await listProfiles();
      setProfiles(data.profiles ?? []);
      setMax(data.max ?? 5);
    } catch (e) {
      const message = e instanceof Error ? e.message.trim() : '';
      setError(
        message && message !== '[object Object]'
          ? message
          : 'No se pudieron cargar los perfiles. Revisa tu conexión.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  // Netflix-style: mientras el usuario elige perfil, precalentamos el catálogo
  // del Inicio (JSON del feed + primeras carátulas) en segundo plano y sin
  // spinner, para que al entrar el Inicio ya tenga contenido en cache. Primero
  // rehidratamos el último perfil usado (loadActiveProfile fija el header
  // X-Profile-Id) por si el feed va scopeado; NO precargamos "Continuar viendo"
  // aquí para no traer datos de un perfil que quizá no sea el que se elija.
  useEffect(() => {
    let cancelled = false;
    loadActiveProfile()
      .catch(() => undefined)
      .finally(() => {
        if (cancelled) return;
        void prefetchFeed(queryClient, i18n.language);
        // Descubrir también se abre desde los tabs: que su primer render no
        // muestre skeleton, igual que Inicio.
        void prefetchDiscover(queryClient, i18n.language);
      });
    return () => {
      cancelled = true;
    };
  }, [queryClient, i18n.language]);

  const enter = useCallback(
    (p: Profile) => {
      // Feed que se empezó a descargar mientras se escribía el PIN (si aplica).
      const warm =
        pinWarmupRef.current?.profileId === p.id
          ? pinWarmupRef.current
          : null;
      pinWarmupRef.current = null;

      // `setActiveProfile` fija el id del perfil en memoria de forma síncrona
      // (apiFetch ya lo manda en X-Profile-Id) y, si cambió, vacía la cache del
      // perfil anterior antes de navegar. La escritura en SecureStore sigue en
      // segundo plano.
      const activated = setActiveProfile(p);

      // Si el feed tibio ya llegó mientras se tecleaba el PIN, lo sembramos
      // antes de navegar: Inicio pinta las filas de inmediato y sin skeleton.
      const seed = (feed: FeedSectionsResponse) => {
        queryClient.setQueryData(
          feedSectionsQuery(i18n.language).queryKey,
          feed,
        );
      };
      if (warm?.feed) seed(warm.feed);

      // Entramos YA: antes se esperaba al feed tibio y a `prefetchHome` antes
      // de navegar, así que tras teclear el PIN la pantalla se quedaba unos
      // segundos "cargando". Lo que falte se completa en segundo plano.
      router.replace('/home');

      // Precarga en segundo plano: si el feed tibio no había llegado, se
      // siembra al resolverse, y luego se lanza el resto (Continuar viendo +
      // carátulas). React Query deduplica con las queries que ya montó Inicio.
      void (async () => {
        await activated;
        // La Biblioteca depende del perfil activo (X-Profile-Id): se precarga en
        // cuanto queda activado, en paralelo con el resto, para que su pestaña
        // abra sin skeleton.
        prefetchLibrary(queryClient);
        if (!warm?.feed && warm) {
          const feed = await warm.promise;
          if (feed) seed(feed);
        }
        await prefetchHome(queryClient, i18n.language).catch(() => undefined);
      })();
    },
    [queryClient, i18n.language],
  );

  const handlePick = useCallback(
    (p: Profile) => {
      if (editing) {
        router.push({ pathname: '/profiles/edit', params: { id: p.id } });
        return;
      }
      if (p.hasPin) {
        // Empieza en cuanto aparece el PIN: los segundos que el usuario tarda en
        // escribirlo se aprovechan para descargar JSON y primeras carátulas.
        // No activamos el perfil ni pedimos "Continuar viendo" hasta validarlo.
        const entry = {
          profileId: p.id,
          promise: warmProfileFeed(p.id),
          feed: null as FeedSectionsResponse | null,
        };
        pinWarmupRef.current = entry;
        // Guardamos el resultado en cuanto llega para poder sembrar la cache
        // antes de navegar (sin esperar al feed después del PIN).
        void entry.promise.then((feed) => {
          if (pinWarmupRef.current === entry) entry.feed = feed;
        });
        setPinFor(p);
        return;
      }
      void enter(p);
    },
    [editing, enter],
  );

  const canAdd = profiles.length < max;

  // El botón de administrar vive arriba a la derecha (como el lápiz de
  // Netflix), no como enlace bajo la grilla: abajo el sitio queda libre.
  const editFocus = useTvFocus();

  return (
    <SafeAreaView
      style={{ flex: 1, backgroundColor: COLORS.background }}
      edges={['top', 'bottom']}
    >
      {!loading && profiles.length > 0 ? (
        <Pressable
          accessibilityLabel={
            editing ? t('Listo') : t('Administrar perfiles')
          }
          accessibilityRole="button"
          onPress={() => setEditing((v) => !v)}
          {...editFocus.focusProps}
          style={(s) => [
            {
              position: 'absolute',
              top: 12,
              right: 16,
              zIndex: 2,
              width: 40,
              height: 40,
              borderRadius: 20,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: editing ? '#3b82f6' : COLORS.surface,
            },
            tvFocusRing(
              editing || (s as { focused?: boolean }).focused === true,
            ),
          ]}
        >
          {editing ? (
            <Check size={18} color="#fff" />
          ) : (
            <Pencil size={18} color="#e5e5e5" />
          )}
        </Pressable>
      ) : null}

      <ScrollView
        contentContainerStyle={{
          flexGrow: 1,
          alignItems: 'center',
          justifyContent: 'center',
          padding: 24,
          gap: 32,
        }}
      >
        <Typography type="h2" weight="bold" align="center">
          ¿Quién está viendo?
        </Typography>

        {loading ? (
          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              justifyContent: 'center',
              gap: 24,
              maxWidth: 460,
            }}
          >
            {[0, 1, 2].map((i) => (
              // Misma estructura/altura que el item real (avatar + gap 10 +
              // nombre body-sm) para que la grilla no salte al cargar.
              <View key={i} style={{ alignItems: 'center', gap: 10, width: AVATAR }}>
                <Skeleton
                  style={{
                    width: AVATAR,
                    height: AVATAR,
                    borderRadius: AVATAR_RADIUS,
                  }}
                />
                {/* Mismo alto reservado que las tarjetas reales (nombre +
                    candado) para que la grilla no cambie de altura al cargar. */}
                <View style={{ height: NAME_AREA_H, alignItems: 'center', paddingTop: 5 }}>
                  <Skeleton style={{ width: 64, height: 14, borderRadius: 4 }} />
                </View>
              </View>
            ))}
          </View>
        ) : error ? (
          <Typography type="body" color="muted" align="center">
            {error}
          </Typography>
        ) : (
          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              justifyContent: 'center',
              gap: 24,
              maxWidth: 460,
            }}
          >
            {profiles.map((p, i) => (
              <ProfileCard
                key={p.id}
                profile={p}
                editing={editing}
                autoFocus={i === 0}
                onPress={() => handlePick(p)}
              />
            ))}

            {canAdd ? (
              <AddCard onPress={() => router.push('/profiles/edit')} />
            ) : null}
          </View>
        )}
      </ScrollView>

      {pinFor ? (
        <PinPrompt
          profile={pinFor}
          onCancel={() => setPinFor(null)}
          onSuccess={() => {
            // Navegar directo; la pantalla se desmonta con el replace, así no
            // se ve la grilla de perfiles entre medio.
            return pinFor ? enter(pinFor) : Promise.resolve();
          }}
        />
      ) : null}
    </SafeAreaView>
  );
}

function ProfileCard({
  profile,
  editing,
  autoFocus = false,
  onPress,
}: {
  profile: Profile;
  editing: boolean;
  autoFocus?: boolean;
  onPress: () => void;
}) {
  const { focused, focusProps } = useTvFocus();
  return (
    <PressableFeedback
      onPress={onPress}
      {...focusProps}
      // Foco inicial en TV: el primer perfil queda enfocado al abrir la pantalla.
      hasTVPreferredFocus={autoFocus}
      style={{ alignItems: 'center', gap: 10, width: AVATAR }}
    >
      <View
        style={[
          {
            width: AVATAR,
            height: AVATAR,
            borderRadius: AVATAR_RADIUS,
            overflow: 'hidden',
            opacity: editing ? 0.6 : 1,
          },
          tvFocusRing(focused),
        ]}
      >
        <Image
          source={avatarSource(profile.avatar)}
          style={{ width: '100%', height: '100%' }}
          contentFit="cover"
        />
        {editing ? (
          <View style={overlayStyle}>
            <Pencil size={28} color="#fff" />
          </View>
        ) : null}
      </View>
      <View style={{ alignItems: 'center', gap: 3, height: NAME_AREA_H }}>
        <Typography type="body-sm" weight="medium" numberOfLines={1}>
          {profile.name}
        </Typography>
        {profile.hasPin ? <Lock size={12} color="#888" /> : null}
      </View>
    </PressableFeedback>
  );
}

function AddCard({ onPress }: { onPress: () => void }) {
  const { focused, focusProps } = useTvFocus();
  return (
    <PressableFeedback
      onPress={onPress}
      {...focusProps}
      style={{ alignItems: 'center', gap: 10, width: AVATAR }}
    >
      <View
        style={[
          {
            width: AVATAR,
            height: AVATAR,
            borderRadius: AVATAR_RADIUS,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: 'rgba(255,255,255,0.08)',
          },
          tvFocusRing(focused),
        ]}
      >
        <Plus size={40} color="#888" />
      </View>
      <View style={{ height: NAME_AREA_H, alignItems: 'center' }}>
        <Typography type="body-sm" color="muted">
          Agregar
        </Typography>
      </View>
    </PressableFeedback>
  );
}

function PinPrompt({
  profile,
  onCancel,
  onSuccess,
}: {
  profile: Profile;
  onCancel: () => void;
  onSuccess: () => Promise<void> | void;
}) {
  const { toast } = useToast();
  const { t } = useTranslation();
  const [pin, setPin] = useState('');
  const [checking, setChecking] = useState(false);
  const inputRef = useRef<TextInputInstance>(null);

  // Flujo "¿Olvidaste tu PIN?": código al correo y, después, PIN nuevo
  // (equivalente al "Editar PIN" de Netflix).
  const [resetting, setResetting] = useState(false);
  const [resetStep, setResetStep] = useState<'code' | 'pin'>('code');
  const [code, setCode] = useState('');
  const [newPin, setNewPin] = useState('');
  const [busy, setBusy] = useState(false);
  // Mientras se comprueba el código no se enseña el campo del PIN nuevo: el
  // segundo paso solo aparece cuando el código es válido.
  const [verifyingCode, setVerifyingCode] = useState(false);
  const codeRef = useRef<TextInputInstance>(null);
  const newPinRef = useRef<TextInputInstance>(null);

  const showError = useCallback(
    (label: string) => {
      toast.show({
        variant: 'danger',
        label,
        icon: <XCircle size={20} color="#ef4444" />,
      });
    },
    [toast],
  );

  // Tras un PIN incorrecto el input se vacía; lo re-enfocamos al terminar la
  // validación con el campo vacío para poder reintentar sin tocar de nuevo.
  useEffect(() => {
    if (checking || resetting) return;
    if (pin.length === 0) {
      const timer = setTimeout(() => inputRef.current?.focus(), 50);
      return () => clearTimeout(timer);
    }
  }, [checking, pin.length, resetting]);

  // Al pasar del código al PIN nuevo, abre el teclado en el campo nuevo.
  useEffect(() => {
    if (!resetting || resetStep !== 'pin') return;
    const timer = setTimeout(() => newPinRef.current?.focus(), 50);
    return () => clearTimeout(timer);
  }, [resetting, resetStep]);

  const submit = useCallback(
    async (value: string) => {
      setChecking(true);
      try {
        const ok = await verifyProfilePin(profile.id, value);
        if (ok) {
          await onSuccess();
        } else {
          setPin('');
          toast.show({
            variant: 'danger',
            label: t('PIN incorrecto'),
            icon: <XCircle size={20} color="#ef4444" />,
          });
        }
      } catch {
        setPin('');
        toast.show({
          variant: 'danger',
          label: t('PIN incorrecto'),
          icon: <XCircle size={20} color="#ef4444" />,
        });
      } finally {
        setChecking(false);
      }
    },
    [profile.id, onSuccess, toast, t],
  );

  const onChange = useCallback(
    (value: string) => {
      setPin(value);
      if (value.length === 4) submit(value); // auto-validar
    },
    [submit],
  );

  // Pide el código al correo y pasa al paso de código. El aviso de error usa
  // el mensaje del backend cuando lo trae (p. ej. "email_failed").
  const requestReset = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      await requestProfilePinReset(profile.id);
      setResetting(true);
      setResetStep('code');
      setCode('');
      setNewPin('');
      setPin('');
    } catch {
      showError(t('No se pudo enviar el correo'));
    } finally {
      setBusy(false);
    }
  }, [busy, profile.id, showError, t]);

  const verifyCode = useCallback(
    async (value: string) => {
      setVerifyingCode(true);
      try {
        const ok = await verifyProfilePinResetCode(profile.id, value);
        if (ok) {
          setResetStep('pin');
          setNewPin('');
        } else {
          setCode('');
          showError(t('Código incorrecto o expirado'));
        }
      } finally {
        setVerifyingCode(false);
      }
    },
    [profile.id, showError, t],
  );

  const saveNewPin = useCallback(
    async (value: string) => {
      setBusy(true);
      try {
        const ok = await confirmProfilePinReset(profile.id, code, value);
        if (ok) {
          await onSuccess();
        } else {
          // El código no valía: vuelve al paso del código para reintentar.
          setNewPin('');
          setCode('');
          setResetStep('code');
          showError(t('Código incorrecto o expirado'));
        }
      } catch {
        setNewPin('');
        setCode('');
        setResetStep('code');
        showError(t('Código incorrecto o expirado'));
      } finally {
        setBusy(false);
      }
    },
    [code, profile.id, onSuccess, showError, t],
  );

  // En TV el botón Atrás del control debe cerrar el PIN y volver a la grilla de
  // perfiles (no salir de la app ni quedarse atascado).
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onCancel();
      return true;
    });
    return () => sub.remove();
  }, [onCancel]);

  return (
    <Pressable
      onPress={onCancel}
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: '#000',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
      }}
    >
      <Pressable
        onPress={() => undefined}
        style={{ alignItems: 'center', gap: 20 }}
      >
        <View style={{ alignItems: 'center', gap: 6 }}>
          <Typography type="h4" weight="bold" align="center">
            {profile.name}
          </Typography>
          <Typography type="body-sm" color="muted" align="center">
            {resetting
              ? t('Restablecer PIN')
              : t('Ingresa el PIN de este perfil')}
          </Typography>
        </View>

        {resetting ? (
          <>
            <Typography
              type="body-sm"
              color="muted"
              align="center"
              style={{ maxWidth: 280 }}
            >
              {resetStep === 'code'
                ? t('Te enviamos un código al correo de tu cuenta.')
                : t('Escribe tu PIN nuevo.')}
            </Typography>
            {resetStep === 'code' ? (
              <>
                <DigitBoxes
                  autoFocus
                  disabled={busy || verifyingCode}
                  inputRef={codeRef}
                  length={6}
                  onChange={(digits) => {
                    setCode(digits);
                    if (digits.length === 6) void verifyCode(digits);
                  }}
                  value={code}
                />
                {verifyingCode ? (
                  <ActivityIndicator color="#888" size="small" />
                ) : null}
              </>
            ) : (
              <DigitBoxes
                autoFocus
                disabled={busy}
                inputRef={newPinRef}
                length={4}
                onChange={(digits) => {
                  setNewPin(digits);
                  if (digits.length === 4) void saveNewPin(digits);
                }}
                value={newPin}
              />
            )}
          </>
        ) : (
          <>
            <DigitBoxes
              autoFocus
              disabled={checking}
              inputRef={inputRef}
              length={4}
              onChange={onChange}
              value={pin}
            />
            <Pressable
              disabled={busy}
              onPress={() => void requestReset()}
              style={(state) => [
                { paddingVertical: 6, paddingHorizontal: 14, borderRadius: 999 },
                tvFocusRing(
                  (state as { focused?: boolean }).focused ?? false,
                ),
              ]}
            >
              <View
                style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}
              >
                {busy ? <ActivityIndicator color="#888" size="small" /> : null}
                <Typography type="body-sm" color="muted" weight="medium">
                  {t('¿Olvidaste tu PIN?')}
                </Typography>
              </View>
            </Pressable>
          </>
        )}

        {/* Volver a elegir perfil. En TV es enfocable con el D-pad; en móvil
            también sirve además de tocar fuera. */}
        <Pressable
          onPress={onCancel}
          style={(state) => [
            { paddingVertical: 10, paddingHorizontal: 24, borderRadius: 999 },
            tvFocusRing((state as { focused?: boolean }).focused ?? false),
          ]}
        >
          <Typography type="body-sm" color="muted" weight="medium">
            {t('Cancelar')}
          </Typography>
        </Pressable>
      </Pressable>
    </Pressable>
  );
}

// Cajas del PIN/código con un input invisible encima que captura el teclado.
// Tocar las cajas re-enfoca el input (antes, una vez cerrado el teclado ya no
// volvía a abrirse).
function DigitBoxes({
  value,
  length,
  onChange,
  autoFocus = false,
  disabled = false,
  inputRef,
}: {
  autoFocus?: boolean;
  disabled?: boolean;
  inputRef: RefObject<TextInputInstance | null>;
  length: number;
  onChange: (digits: string) => void;
  value: string;
}) {
  const wide = length > 4;
  return (
    <Pressable
      onPress={() => inputRef.current?.focus()}
      style={{ width: wide ? 296 : 240, height: 56 }}
    >
      <TextInput
        autoFocus={autoFocus}
        caretHidden
        editable={!disabled}
        keyboardType="number-pad"
        maxLength={length}
        onChangeText={(text) =>
          onChange(text.replace(/\D/g, '').slice(0, length))
        }
        ref={inputRef}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          opacity: 0,
        }}
        value={value}
      />
      <View
        pointerEvents="none"
        style={{
          flexDirection: 'row',
          gap: wide ? 8 : 12,
          justifyContent: 'center',
        }}
      >
        {Array.from({ length }, (_, i) => (
          <View
            key={i}
            style={{
              width: wide ? 42 : 48,
              height: 56,
              borderRadius: 12,
              backgroundColor: 'rgba(255,255,255,0.1)',
              borderWidth: value.length === i ? 2 : 0,
              borderColor: '#3b82f6',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {value.length > i ? (
              <View
                style={{
                  width: 12,
                  height: 12,
                  borderRadius: 6,
                  backgroundColor: '#fff',
                }}
              />
            ) : null}
          </View>
        ))}
      </View>
    </Pressable>
  );
}

const overlayStyle = {
  position: 'absolute' as const,
  top: 0,
  left: 0,
  right: 0,
  bottom: 0,
  alignItems: 'center' as const,
  justifyContent: 'center' as const,
  backgroundColor: 'rgba(0,0,0,0.4)',
};
