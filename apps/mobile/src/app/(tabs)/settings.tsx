import { Image } from 'expo-image';
import { router, useFocusEffect } from 'expo-router';
import { GlassIcon } from '@/components/glass-icon';
import { LanguageSheet } from '@/components/language-sheet';
import { SUPPORTED_LANGUAGES } from '@/lib/i18n/languages';
import {
  Button,
  Card,
  ListGroup,
  Separator,
  Skeleton,
  Typography,
} from 'heroui-native';
import { type ComponentProps, useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LoginOptionsSheet } from '@/components/login-options-sheet';
import { WebSettingsSheet } from '@/components/web-settings-sheet';
import { signOutFromGoogle } from '@/lib/auth-client';
import { useAppSurface } from '@/hooks/use-app-surface';
import { type AppMode, setAppMode } from '@/lib/app-mode';
import { apiFetch } from '@/lib/api';
import {
  canUpdateInApp,
  checkAppUpdate,
  installedAppVersion,
} from '@/lib/app-update';
import { API_URL, clearAccessToken } from '@/lib/auth';
import { useTvFocus, tvFocusRing } from '@/hooks/use-tv-focus';
import { avatarSource } from '@/lib/avatars';
import {
  clearActiveProfile,
  getActiveProfileSnapshot,
  type Profile,
  refreshActiveProfile,
} from '@/lib/profiles';
import { queryClient } from '@/lib/query';
import { COLORS } from '@/lib/theme';

interface SessionUser {
  id: string;
  email: string;
  name?: string | null;
  username?: string | null;
  image?: string | null;
}

interface SessionResponse {
  user: SessionUser;
}

export default function SettingsTab() {
  const { t, i18n } = useTranslation();
  // Sheet de selección de idioma (se abre desde la lista de Perfil).
  const [langOpen, setLangOpen] = useState(false);
  // Etiqueta legible del idioma activo para mostrar en la lista.
  const currentLanguageLabel =
    SUPPORTED_LANGUAGES.find((l) => l.code === i18n.language)?.label ??
    i18n.language;
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Se siembra con el perfil en memoria: así el avatar de Configuración sale
  // con el mismo valor que el del tab desde el primer frame, sin pasar por el
  // negro por defecto mientras resuelve el refresco.
  const [profile, setProfile] = useState<Profile | null>(() =>
    getActiveProfileSnapshot(),
  );
  // true una vez que `loadActiveProfile()` resolvió al menos una vez (perfil
  // puede ser legítimamente null, así que no basta con chequear `profile`).
  const [profileLoaded, setProfileLoaded] = useState(false);
  // Sesión + modo (local/stream), revalidados en cada focus. Mientras carga es
  // null; sin sesión mostramos el CTA de iniciar sesión; con sesión, la cuenta.
  const surface = useAppSurface();
  const authed = surface ? surface.authed : null;
  const mode = surface?.mode;
  // Drawer de login por QR (modo Stream).
  const [loginOpen, setLoginOpen] = useState(false);
  // Hoja de configuración nativa (calidad, debrid, complementos).
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const updateFocus = useTvFocus();
  const webSettingsFocus = useTvFocus();
  const privacyFocus = useTvFocus();
  const termsFocus = useTvFocus();

  // El perfil activo se carga aparte: copia local al instante y, con red,
  // contraste con el backend (el avatar o el nombre pueden haberse cambiado
  // desde la web y la copia de SecureStore no lo sabría).
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      refreshActiveProfile()
        .then((p) => {
          if (!cancelled) setProfile(p);
        })
        .catch(() => undefined)
        .finally(() => {
          if (!cancelled) setProfileLoaded(true);
        });
      return () => {
        cancelled = true;
      };
    }, []),
  );

  const handleSwitchProfile = useCallback(async () => {
    await clearActiveProfile();
    router.replace('/profiles');
  }, []);

  // Cambia entre modo stream (catálogo) y local (Reproducir video) SIN cerrar
  // sesión. Al volver a Inicio se ve el modo elegido.
  const handleSwitchMode = useCallback(async (next: AppMode) => {
    await setAppMode(next);
    router.replace('/home');
  }, []);

  // Solo pedimos la sesión al backend cuando hay token; sin él no hay nada que
  // pedir (evita un 401 y un mensaje de error espurio en modo local). Todo lo que
  // depende de `loading` está gateado por `authed === true`, así que no hace falta
  // tocar `loading` cuando no hay sesión.
  useEffect(() => {
    if (authed !== true) {
      // Sin sesión no hay email que mostrar: limpiamos el user para que la
      // tarjeta de email desaparezca de inmediato al cerrar sesión (antes se
      // quedaba pegada hasta reiniciar la app, porque este efecto salía sin
      // resetear `user`).
      setTimeout(() => setUser(null), 0);
      return;
    }
    let cancelled = false;
    apiFetch<SessionResponse | null>('/api/auth/get-session')
      .then((data) => {
        if (!cancelled) setUser(data?.user ?? null);
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : t('Error de sesión'));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [authed, t]);

  const handleLogout = () => {
    // Navegamos antes de esperar a SecureStore: esas operaciones pueden tardar
    // varios segundos y no deben dejar visible la pantalla de Ajustes.
    setUser(null);
    setProfile(null);
    router.replace('/welcome');

    // La caché de React Query es module-scope y sobrevive al logout: feed,
    // Live TV y watch-providers de la cuenta anterior no deben quedar
    // disponibles para la siguiente. SecureStore se limpia en paralelo.
    queryClient.clear();

    // La limpieza persiste en segundo plano mientras la bienvenida ya está
    // visible. Se refresca la superficie al terminar para que el estado global
    // también quede actualizado sin retrasar la navegación.
    void Promise.all([
      clearActiveProfile(),
      // Cierra también la cuenta de Google recordada por el SDK: así el
      // siguiente "Continuar con Google" vuelve a mostrar el selector y se
      // puede entrar con otra cuenta.
      signOutFromGoogle(),
      clearAccessToken(),
      setAppMode('stream'),
    ])
      .then(() => surface?.refresh())
      .catch((error: unknown) => {
        console.error('No se pudo completar el cierre de sesión.', error);
      });
  };

  const handleLogin = useCallback(() => {
    setLoginOpen(true);
  }, []);

  // Comprueba si hay un APK más nuevo. Si lo hay abre /update; si no, avisa
  // que ya está al día. Solo existe en la variante Dev de Android.
  const handleCheckUpdate = useCallback(async () => {
    if (checkingUpdate) return;
    setCheckingUpdate(true);
    try {
      const found = await checkAppUpdate();
      if (found) {
        router.push('/update');
      } else {
        Alert.alert(
          t('Estás al día'),
          `${t('Versión instalada')} ${installedAppVersion()}`,
        );
      }
    } finally {
      setCheckingUpdate(false);
    }
  }, [checkingUpdate, t]);

  // Abre la hoja de configuración nativa (calidad de fuentes, debrid,
  // complementos, Live TV y filas de Descubrir). Antes esto abría
  // /home/account en el navegador.
  const handleOpenSettings = useCallback(() => {
    setSettingsOpen(true);
  }, []);

  // Privacidad y términos se leen en el navegador: son las mismas páginas que
  // enlaza Google en el consentimiento OAuth y la ficha de la tienda.
  const openLegal = useCallback((page: 'privacy' | 'terms') => {
    Linking.openURL(`${API_URL}/${page}`).catch(() => {
      /* sin navegador disponible: ignorar */
    });
  }, []);

  // Vuelve a la bienvenida (salir del modo local): deja el modo por defecto
  // para que un arranque en frío vuelva a mostrar la elección de cuenta.
  const handleBackToWelcome = useCallback(async () => {
    await setAppMode('stream');
    await surface?.refresh();
    router.replace('/welcome');
  }, [surface]);

  // `surface`, `profile` y la sesión resuelven en ticks distintos vía
  // SecureStore/fetch aunque no haya red lenta; sin este gate combinado cada
  // bloque de abajo aparece por separado apenas resuelve, dando el efecto de
  // "cascada" (texto primero, resto cayendo). Con `ready`, todo el contenido
  // variable se pinta de una sola vez.
  const sessionReady = authed !== true || !loading;
  const ready = surface !== null && profileLoaded && sessionReady;
  // `insets.top` viene de `initialWindowMetrics` (sembrado sincrónicamente por
  // SafeAreaProvider en _layout.tsx): a diferencia de `<SafeAreaView>` (nativo,
  // mide en un frame posterior al primer render), esto evita el salto donde el
  // contenido aparece pegado arriba y luego "baja" a su padding correcto.
  const insets = useSafeAreaInsets();

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: COLORS.background,
        paddingTop: insets.top,
      }}
    >
      <ScrollView contentContainerClassName="gap-6 px-4 py-6">
        <View className="gap-1">
          <Typography type="h2">{t('Configuración')}</Typography>
          <Typography type="body" color="muted">
            {t('Tu cuenta y preferencias')}
          </Typography>
        </View>

        {ready ? (
          <>
            {authed === false ? (
              <>
                <Card>
                  <Card.Body className="items-center gap-4">
                    <Image
                      source={require('../../../assets/images/onevid-icon.png')}
                      contentFit="cover"
                      style={{ width: 68, height: 68, borderRadius: 18 }}
                    />
                    <View className="items-center gap-1">
                      <Typography type="h5" align="center">
                        {t('Modo Stream')}
                      </Typography>
                      <Typography type="body-sm" color="muted" align="center">
                        {t('Inicia sesión para el modo stream.')}
                      </Typography>
                    </View>
                    <FocusButton
                      onPress={handleLogin}
                      size="sm"
                      style={{ alignSelf: 'stretch' }}
                    >
                      {t('Iniciar sesión')}
                    </FocusButton>
                  </Card.Body>
                </Card>

                {/* Salida del modo local: vuelve a la pantalla de bienvenida
                    para poder elegir iniciar sesión u otra opción. */}
                <FocusButton
                  onPress={handleBackToWelcome}
                  variant="ghost"
                  size="sm"
                  style={{ alignSelf: 'stretch' }}
                >
                  {t('Volver')}
                </FocusButton>
              </>
            ) : null}

            {authed === true && error ? (
              <Card>
                <Card.Body>
                  <Typography type="body-sm" color="muted">
                    {error}
                  </Typography>
                </Card.Body>
              </Card>
            ) : null}

            {/* Con sesión mostramos SIEMPRE la Card de perfil, tenga o no un
                perfil activo. Sin este caso `!profile`, un usuario autenticado
                sin perfil elegido (p. ej. cerró la app durante /profiles, o se
                perdió el perfil guardado) quedaba sin ninguna entrada a /profiles
                fuera del arranque (_layout solo enruta ahí con hasToken&&!profile
                al boot) → no podía elegir/cambiar de perfil, sobre todo en móvil. */}
            {authed === true ? (
              <Card>
                <Card.Body className="flex-row items-center gap-4">
                  <Image
                    source={avatarSource(profile?.avatar)}
                    style={{ width: 56, height: 56, borderRadius: 28 }}
                    contentFit="cover"
                  />
                  <View className="flex-1 gap-0.5">
                    <Typography type="body-xs" color="muted">
                      {t('Perfil')}
                    </Typography>
                    <Typography type="h5">
                      {profile ? profile.name : t('Sin perfil')}
                    </Typography>
                  </View>
                  <Pressable
                    onPress={handleSwitchProfile}
                    style={(s) => [
                      { paddingVertical: 8, paddingHorizontal: 14, borderRadius: 999 },
                      tvFocusRing((s as { focused?: boolean }).focused ?? false),
                    ]}
                  >
                    <Typography
                      type="body-sm"
                      weight="medium"
                      style={{ color: '#3b82f6' }}
                    >
                      {profile ? t('Cambiar') : t('Elegir perfil')}
                    </Typography>
                  </Pressable>
                </Card.Body>
              </Card>
            ) : null}

            {user ? (
              <ListGroup>
                <ListGroup.Item>
                  <ListGroup.ItemPrefix>
                    <GlassIcon name="inbox" size={24} />
                  </ListGroup.ItemPrefix>
                  <ListGroup.ItemContent>
                    <ListGroup.ItemTitle>{t('Email')}</ListGroup.ItemTitle>
                    <ListGroup.ItemDescription>
                      {user.email}
                    </ListGroup.ItemDescription>
                  </ListGroup.ItemContent>
                </ListGroup.Item>
                <Separator className="mx-4" />
                <LanguageRow
                  label={currentLanguageLabel}
                  onPress={() => setLangOpen(true)}
                />
                <Separator className="mx-4" />
                <ListGroup.Item
                  onPress={handleOpenSettings}
                  {...webSettingsFocus.focusProps}
                  style={tvFocusRing(webSettingsFocus.focused)}
                >
                  <ListGroup.ItemPrefix>
                    <GlassIcon name="circle-arrow-right" size={24} />
                  </ListGroup.ItemPrefix>
                  <ListGroup.ItemContent>
                    <ListGroup.ItemTitle>
                      {t('Configuración')}
                    </ListGroup.ItemTitle>
                    <ListGroup.ItemDescription>
                      {t('Configura tu cuenta')}
                    </ListGroup.ItemDescription>
                  </ListGroup.ItemContent>
                  <ListGroup.ItemSuffix />
                </ListGroup.Item>
              </ListGroup>
            ) : null}

            {canUpdateInApp ? (
              <ListGroup>
                <ListGroup.Item
                  onPress={() => void handleCheckUpdate()}
                  {...updateFocus.focusProps}
                  style={tvFocusRing(updateFocus.focused)}
                >
                  <ListGroup.ItemPrefix>
                    <GlassIcon name="circle-arrow-right" size={24} />
                  </ListGroup.ItemPrefix>
                  <ListGroup.ItemContent>
                    <ListGroup.ItemTitle>
                      {checkingUpdate
                        ? t('Buscando actualizaciones…')
                        : t('Buscar actualizaciones')}
                    </ListGroup.ItemTitle>
                    <ListGroup.ItemDescription>
                      {t('Versión')} {installedAppVersion()}
                    </ListGroup.ItemDescription>
                  </ListGroup.ItemContent>
                  <ListGroup.ItemSuffix />
                </ListGroup.Item>
              </ListGroup>
            ) : null}

            {/* Legal y atribución: TMDB exige el aviso y el logo en la app,
                y las tiendas exigen enlazar la política de privacidad. */}
            <ListGroup>
              <ListGroup.Item
                onPress={() => openLegal('privacy')}
                {...privacyFocus.focusProps}
                style={tvFocusRing(privacyFocus.focused)}
              >
                <ListGroup.ItemPrefix>
                  <GlassIcon name="doc-folder" size={24} />
                </ListGroup.ItemPrefix>
                <ListGroup.ItemContent>
                  <ListGroup.ItemTitle>
                    {t('Política de privacidad')}
                  </ListGroup.ItemTitle>
                </ListGroup.ItemContent>
                <ListGroup.ItemSuffix />
              </ListGroup.Item>
              <Separator className="mx-4" />
              <ListGroup.Item
                onPress={() => openLegal('terms')}
                {...termsFocus.focusProps}
                style={tvFocusRing(termsFocus.focused)}
              >
                <ListGroup.ItemPrefix>
                  <GlassIcon name="circle-arrow-right" size={24} />
                </ListGroup.ItemPrefix>
                <ListGroup.ItemContent>
                  <ListGroup.ItemTitle>
                    {t('Términos del servicio')}
                  </ListGroup.ItemTitle>
                </ListGroup.ItemContent>
                <ListGroup.ItemSuffix />
              </ListGroup.Item>
            </ListGroup>

            <View style={{ alignItems: 'center', gap: 8, paddingVertical: 8 }}>
              <Image
                source={require('../../../assets/images/tmdb-logo.png')}
                contentFit="contain"
                accessibilityLabel="TMDB"
                style={{ width: 132, height: 17 }}
              />
              <Typography type="body-xs" color="muted" align="center">
                {t('Esta aplicación usa TMDB y las API de TMDB, pero no está avalada, certificada ni aprobada por TMDB.')}
              </Typography>
              <Typography type="body-xs" color="muted" align="center">
                {t('Datos de disponibilidad de streaming: TMDB y JustWatch.')}
              </Typography>
            </View>

            {authed === true && !Platform.isTV ? (
              <FocusButton
                onPress={() =>
                  handleSwitchMode(mode === 'local' ? 'stream' : 'local')
                }
                variant="secondary"
              >
                {mode === 'local'
                  ? t('Cambiar a modo Stream')
                  : t('Cambiar a modo Local')}
              </FocusButton>
            ) : null}

            {authed === true ? (
              <FocusButton onPress={handleLogout} variant="secondary">
                {t('Cerrar sesión')}
              </FocusButton>
            ) : null}
          </>
        ) : (
          <>
            {/* Skeleton genérico de página completa: se pinta mientras
                surface/perfil/sesión resuelven, para que el contenido real
                aparezca todo de una vez en vez de bloque a bloque. */}
            <Card>
              <Card.Body className="flex-row items-center gap-4">
                <Skeleton style={{ width: 56, height: 56, borderRadius: 28 }} />
                <View style={{ flex: 1, gap: 6 }}>
                  <Skeleton style={{ width: 44, height: 12, borderRadius: 4 }} />
                  <Skeleton style={{ width: 110, height: 20, borderRadius: 4 }} />
                </View>
                <Skeleton style={{ width: 56, height: 16, borderRadius: 4 }} />
              </Card.Body>
            </Card>

            <Card>
              <Card.Body className="gap-0">
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 16,
                    paddingVertical: 8,
                  }}
                >
                  <Skeleton style={{ width: 36, height: 36, borderRadius: 10 }} />
                  <View style={{ gap: 6 }}>
                    <Skeleton style={{ width: 60, height: 14, borderRadius: 4 }} />
                    <Skeleton style={{ width: 170, height: 12, borderRadius: 4 }} />
                  </View>
                </View>
                <Separator className="mx-4" />
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 16,
                    paddingVertical: 8,
                  }}
                >
                  <Skeleton style={{ width: 36, height: 36, borderRadius: 10 }} />
                  <View style={{ gap: 6 }}>
                    <Skeleton style={{ width: 70, height: 14, borderRadius: 4 }} />
                    <Skeleton style={{ width: 90, height: 12, borderRadius: 4 }} />
                  </View>
                </View>
              </Card.Body>
            </Card>
          </>
        )}
      </ScrollView>

      <LoginOptionsSheet
        visible={loginOpen}
        onClose={() => setLoginOpen(false)}
      />
      <LanguageSheet visible={langOpen} onClose={() => setLangOpen(false)} />
      <WebSettingsSheet
        visible={settingsOpen}
        onClose={() => setSettingsOpen(false)}
      />
    </View>
  );
}

// Fila de idioma para la lista de Perfil: abre el sheet de selección. Muestra el
// idioma activo como descripción y una flecha (chevron) por defecto a la derecha.
function LanguageRow({
  label,
  onPress,
}: {
  label: string;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const { focused, focusProps } = useTvFocus();
  return (
    <ListGroup.Item onPress={onPress} {...focusProps} style={tvFocusRing(focused)}>
      <ListGroup.ItemPrefix>
        <GlassIcon name="badge-sparkle" size={24} />
      </ListGroup.ItemPrefix>
      <ListGroup.ItemContent>
        <ListGroup.ItemTitle>{t('Idioma')}</ListGroup.ItemTitle>
        <ListGroup.ItemDescription>{label}</ListGroup.ItemDescription>
      </ListGroup.ItemContent>
      <ListGroup.ItemSuffix />
    </ListGroup.Item>
  );
}

// Button de HeroUI con anillo de foco para TV (en móvil tvFocusRing es null).
function FocusButton({ children, style, ...props }: ComponentProps<typeof Button>) {
  const { focused, focusProps } = useTvFocus();
  return (
    <Button {...props} {...focusProps} style={[style, tvFocusRing(focused)]}>
      {children}
    </Button>
  );
}
