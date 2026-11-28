import { SkipForward } from 'lucide-react-native';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTvFocus, tvFocusRing } from '@/hooks/use-tv-focus';
import type { SkipInterval, SkipIntervalType } from '@/lib/skip-intervals';

function labelKey(type: SkipIntervalType): string {
  if (type === 'recap') {
    return 'Saltar resumen';
  }
  if (
    type === 'outro' ||
    type === 'ed' ||
    type === 'mixed-ed' ||
    type === 'credits' ||
    type === 'movie-credits'
  ) {
    return 'Saltar créditos';
  }
  return 'Saltar intro';
}

/**
 * Botón para saltar el segmento activo (intro/recap/créditos).
 *
 * Va como hermano de `<LibVlcPlayerView>`, nunca como prop de la vista nativa:
 * cualquier prop nueva allí puede destruir y recrear el player. Abajo a la
 * izquierda para no chocar con el botón de siguiente episodio (abajo a la
 * derecha), y enfocable con el D-pad.
 */
export function SkipIntroButton({
  interval,
  onSkip,
}: {
  interval: SkipInterval;
  onSkip: () => void;
}) {
  const { t } = useTranslation();
  const { focused, focusProps } = useTvFocus();

  return (
    <View style={styles.wrap} pointerEvents="box-none">
      <Pressable
        accessibilityLabel={t(labelKey(interval.type))}
        accessibilityRole="button"
        onPress={onSkip}
        style={[styles.button, tvFocusRing(focused)]}
        {...focusProps}
      >
        <SkipForward size={16} color="#000" fill="#000" />
        <Text numberOfLines={1} style={styles.label}>
          {t(labelKey(interval.type))}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 16,
    bottom: 96,
    alignItems: 'flex-start',
    zIndex: 25,
  },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.92)',
  },
  label: { color: '#000', fontSize: 14, fontWeight: '600', maxWidth: 220 },
});
