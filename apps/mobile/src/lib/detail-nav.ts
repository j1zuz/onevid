import type { QueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import type { MediaMeta } from '@/lib/api';

/**
 * Siembra la cache del detalle con la metadata parcial que ya conocemos
 * (catálogo, reproductor…). Queda marcada como stale (`updatedAt: 0`) para que
 * el detalle muestre el contenido al instante y pida la metadata completa en
 * segundo plano. No pisa una cache ya existente (más completa).
 */
export function seedDetailCache(
  queryClient: QueryClient,
  item: MediaMeta,
  lang: string,
): void {
  const key = ['detail', item.type, item.id, lang];
  if (queryClient.getQueryData(key) === undefined) {
    queryClient.setQueryData(key, item, { updatedAt: 0 });
  }
}

export function navigateToDetail(queryClient: QueryClient, item: MediaMeta, lang: string) {
  seedDetailCache(queryClient, item, lang);
  router.push({ pathname: '/detail/[type]/[id]', params: { type: item.type, id: item.id } });
}
