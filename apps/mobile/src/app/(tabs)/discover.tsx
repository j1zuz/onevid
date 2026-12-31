import { useQuery, useQueryClient } from '@tanstack/react-query';
import { LinearGradient } from 'expo-linear-gradient';
import { ScrollShadow, SearchField, Skeleton, Typography } from 'heroui-native';
import { Search } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EmptyState } from '@/components/empty-state';
import { LocalVideoImport } from '@/components/local-video-import';
import { PosterCard } from '@/components/poster-card';
import { LiveTvRow } from '@/components/home/live-tv-row';
import { PosterRow } from '@/components/home/poster-row';
import { useAppSurface } from '@/hooks/use-app-surface';
import { useResponsive } from '@/hooks/use-responsive';
import { apiFetch, type MediaMeta } from '@/lib/api';
import { navigateToDetail } from '@/lib/detail-nav';
import { COLORS } from '@/lib/theme';
import { discoverSectionsQuery, prefetchMediaImages, prefetchRowImages } from '@/lib/home-feed';

// Filas de skeleton mientras llega el feed: no sabemos cuántas trae hasta que
// responde el backend.
const SKELETON_ROWS = 2;

export default function DiscoverTab() {
  const { t, i18n } = useTranslation();
  // Idioma activo en las query keys: al cambiarlo, React Query refetchea el
  // catálogo/búsqueda en el nuevo idioma en vez de servir la cache anterior.
  const lang = i18n.language;
  const queryClient = useQueryClient();
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const { posterColumns } = useResponsive();
  // `insets.top` viene de `initialWindowMetrics` (sembrado sincrónicamente por
  // SafeAreaProvider en _layout.tsx): a diferencia de `<SafeAreaView>` (nativo,
  // mide en un frame posterior al primer render), esto evita el salto donde el
  // contenido aparece pegado arriba y luego "baja" a su padding correcto.
  const insets = useSafeAreaInsets();

  // Buscar es parte del modo Stream: en modo local mostramos un empty state y no
  // pedimos catálogo. `surface` se revalida en cada focus.
  const surface = useAppSurface();
  const streamMode = surface?.showLocal === false;
  // El catálogo usa el TMDB global de onevid; no bloqueamos la búsqueda detrás
  // del setup antiguo de cada usuario.
  const catalogEnabled = streamMode && surface?.authed === true;

  const isSearching = query.trim().length > 0;

  // Debounce de la búsqueda.
  useEffect(() => {
    const trimmed = query.trim();
    const timer = setTimeout(() => setDebouncedQuery(trimmed), 400);
    return () => clearTimeout(timer);
  }, [query]);

  // Las filas de Descubrir son las que el usuario configuró en la web (pestaña
  // "Descubrir" del paso 2), no un selector de cadena local: así esta pantalla
  // y la web muestran lo mismo. Igual que el Inicio, en una sola petición.
  const feedQuery = useQuery({
    ...discoverSectionsQuery(lang),
    enabled: catalogEnabled && !isSearching,
  });
  const sections = useMemo(
    () => feedQuery.data?.sections ?? [],
    [feedQuery.data?.sections],
  );
  const catalogLoading = feedQuery.isLoading;

  useEffect(() => {
    if (sections.length > 0) {
      prefetchRowImages(sections);
    }
  }, [sections]);

  // Búsqueda: cubre películas y series, intercaladas.
  const searchMoviesQuery = useQuery({
    queryKey: ['search', debouncedQuery, 'movie', lang],
    queryFn: () =>
      apiFetch<{ results: MediaMeta[] }>(
        `/api/search?q=${encodeURIComponent(debouncedQuery)}&type=movie`,
      ).then((r) => r.results ?? []),
    enabled: catalogEnabled && isSearching && debouncedQuery.length > 0,
  });
  const searchSeriesQuery = useQuery({
    queryKey: ['search', debouncedQuery, 'series', lang],
    queryFn: () =>
      apiFetch<{ results: MediaMeta[] }>(
        `/api/search?q=${encodeURIComponent(debouncedQuery)}&type=series`,
      ).then((r) => r.results ?? []),
    enabled: catalogEnabled && isSearching && debouncedQuery.length > 0,
  });

  const searchResults = useMemo(
    () =>
      interleave(
        searchMoviesQuery.data ?? [],
        searchSeriesQuery.data ?? [],
      ),
    [searchMoviesQuery.data, searchSeriesQuery.data],
  );
  useEffect(() => {
    if (searchResults.length > 0) prefetchMediaImages(searchResults);
  }, [searchResults]);
  // Resultados en filas de `posterColumns` celdas con `flex: 1`. La grilla es
  // una View normal, no un FlatList: como máximo son 40 títulos y así no se
  // anida un VirtualizedList dentro del ScrollView. Antes era un único
  // contenedor con `flexWrap` y celdas `flex: 1/columnas`: con base 0 Yoga las
  // metía todas en una sola línea y las encogía a ~0 px, así que la búsqueda
  // parecía no devolver nada.
  const resultRows = useMemo(() => {
    const rows: MediaMeta[][] = [];
    for (let i = 0; i < searchResults.length; i += posterColumns) {
      rows.push(searchResults.slice(i, i + posterColumns));
    }
    return rows;
  }, [searchResults, posterColumns]);
  const searchLoading =
    searchMoviesQuery.isLoading ||
    searchSeriesQuery.isLoading ||
    debouncedQuery !== query.trim();
  const searchError =
    !searchLoading &&
    searchMoviesQuery.isError &&
    searchSeriesQuery.isError
      ? t('Error de búsqueda')
      : null;

  const handlePressItem = useCallback(
    (item: MediaMeta) => {
      navigateToDetail(queryClient, item, lang);
    },
    [queryClient, lang],
  );



  if (surface == null)
    return <View style={{ flex: 1, backgroundColor: COLORS.background }} />;
  // Modo local: Descubrir pasa a servir para agregar videos propios a la
  // biblioteca local (galería o URL), sin cuenta.
  if (surface.showLocal) return <LocalVideoImport />;
  // Stream sin sesión (TV): empty state pidiendo iniciar sesión.
  if (!surface.authed)
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: COLORS.background,
          paddingTop: insets.top,
        }}
      >
        <EmptyState
          icon={<Search size={32} color="#9ca3af" />}
          title={t('Descubrir')}
          description={
            surface.authed
              ? t('Disponible en modo Stream.')
              : t('Inicia sesión para buscar tu contenido.')
          }
        />
      </View>
    );
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: COLORS.background,
        paddingTop: insets.top,
      }}
    >
      <ScrollShadow
        style={{ flex: 1 }}
        size={28}
        color={COLORS.background}
        LinearGradientComponent={LinearGradient}
      >
        <ScrollView
          contentContainerStyle={{ gap: 16, paddingVertical: 16, paddingBottom: 32 }}
        >
          <View
            style={{
              paddingHorizontal: 16,
              flexDirection: Platform.isTV ? 'column' : 'row',
              alignItems: Platform.isTV ? 'stretch' : 'center',
              gap: 16,
            }}
          >
            <Typography type="h2">{t('Descubrir')}</Typography>
            <View style={{ flex: 1, minWidth: 0 }}>
              <SearchField value={query} onChange={setQuery}>
                <SearchField.Group>
                  <SearchField.SearchIcon />
                  <SearchField.Input
                    // Mismo ajuste que en Live TV: la línea se centra con el
                    // icono en Android (`includeFontPadding: false`) y la altura
                    // es mínima, no fija.
                    className="min-h-11 text-sm"
                    placeholder={t('Buscar películas, series…')}
                    style={{
                      includeFontPadding: false,
                      paddingVertical: 0,
                      textAlignVertical: 'center',
                    }}
                  />
                  <SearchField.ClearButton />
                </SearchField.Group>
              </SearchField>
            </View>
          </View>

          {isSearching ? (
            <View style={{ paddingHorizontal: 16, gap: 16 }}>
              {searchLoading ? <SkeletonGrid columns={posterColumns} /> : null}

              {!searchLoading && searchError ? (
                <Typography type="body-sm" color="muted" align="center">
                  {searchError}
                </Typography>
              ) : null}

              {!searchLoading && !searchError && searchResults.length === 0 ? (
                <Typography type="body" color="muted" align="center">
                  {t('No encontramos nada para «{{query}}».', { query: query.trim() })}
                </Typography>
              ) : null}

              {!searchLoading && searchResults.length > 0 ? (
                <View style={{ gap: 12 }}>
                  {resultRows.map((row) => (
                    <View
                      key={row.map((item) => `${item.type}:${item.id}`).join('|')}
                      style={{ flexDirection: 'row', gap: 12 }}
                    >
                      {row.map((item) => (
                        <View
                          key={`${item.type}:${item.id}`}
                          style={{ flex: 1 }}
                        >
                          <PosterCard
                            item={item}
                            onPress={() => handlePressItem(item)}
                          />
                        </View>
                      ))}
                      {/* Relleno para que la última fila incompleta no estire
                          sus tarjetas respecto a las demás. */}
                      {Array.from({
                        length: posterColumns - row.length,
                      }).map((_, index) => (
                        // biome-ignore lint/suspicious/noArrayIndexKey: relleno estático
                        <View key={`spacer-${index}`} style={{ flex: 1 }} />
                      ))}
                    </View>
                  ))}
                </View>
              ) : null}
            </View>
          ) : (
            <>
              {catalogLoading
                ? Array.from({ length: SKELETON_ROWS }).map((_, i) => (
                    <PosterRow
                      items={[]}
                      // biome-ignore lint/suspicious/noArrayIndexKey: placeholder fijo
                      key={i}
                      loading
                      title=""
                    />
                  ))
                : sections.map((section) =>
                    section.kind === 'live' ? (
                      <LiveTvRow
                        enabled={catalogEnabled}
                        group={section.liveGroup}
                        key={section.id}
                        sourceId={section.liveSourceId}
                        title={section.title}
                      />
                    ) : (
                      <PosterRow
                        items={section.items}
                        href={section.href}
                        key={section.id}
                        onPressItem={handlePressItem}
                        topTen={section.topTen}
                        topTenRanks={section.topTenRanks}
                        title={section.title}
                      />
                    ),
                  )}

              {!catalogLoading && sections.length === 0 ? (
                <Typography
                  type="body-sm"
                  color="muted"
                  align="center"
                  style={{ paddingHorizontal: 16 }}
                >
                  {t(
                    'No hay títulos para mostrar. Restaura las filas en Configuración.',
                  )}
                </Typography>
              ) : null}
            </>
          )}
        </ScrollView>
      </ScrollShadow>
    </View>
  );
}

function SkeletonGrid({ columns = 2 }: { columns?: number }) {
  // Ancho por celda dejando ~3% de gap entre columnas.
  const itemWidth = gridItemWidth(columns);
  return (
    <View
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 12,
      }}
    >
      {Array.from({ length: columns * 3 }).map((_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static placeholder
        <View key={i} style={{ width: itemWidth, gap: 6 }}>
          <Skeleton
            style={{ width: '100%', aspectRatio: 16 / 9, borderRadius: 12 }}
          />
          <Skeleton style={{ height: 14, borderRadius: 4 }} />
          <Skeleton style={{ height: 10, width: '60%', borderRadius: 4 }} />
        </View>
      ))}
    </View>
  );
}

/**
 * Ancho de celda para una grilla con `columns` columnas y un hueco de ~3 %
 * entre ellas. En una fila con `flexWrap` hay que fijar el ancho real: los
 * `flex` con base 0 dejan todas las celdas en la misma línea.
 */
function gridItemWidth(columns: number) {
  return `${Math.floor(100 / columns) - 3}%` as `${number}%`;
}

function interleave<T>(a: T[], b: T[]): T[] {
  const out: T[] = [];
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    if (a[i]) out.push(a[i]);
    if (b[i]) out.push(b[i]);
  }
  return out;
}
