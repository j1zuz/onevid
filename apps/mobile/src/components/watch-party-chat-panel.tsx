import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { Input, Skeleton, Typography } from 'heroui-native';
import { ImagePlus, Mic, Send, Share2, SmilePlus, X } from 'lucide-react-native';
import {
  type ComponentProps,
  type ForwardRefExoticComponent,
  type RefAttributes,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  FlatList,
  Keyboard,
  Modal,
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { WebView } from 'react-native-webview';
import { SafeAreaView } from 'react-native-safe-area-context';
import { avatarSource } from '@/lib/avatars';
import {
  MESSAGE_REACTIONS,
  QUICK_REACTIONS,
  type WatchChatMessage,
} from '@/lib/watch-party';

const DRAFT_EMOJIS = [
  '😀','😁','😂','🤣','😊','😍','🥰','😘','😎','🤩',
  '🤔','😅','😭','😢','😡','🤯','😱','🥳','😴','🤗',
  '👍','👎','👏','🙌','🤝','💪','🙏','✌️','👌','🫶',
  '❤️','🧡','💛','💚','💙','💜','🖤','🤍','💔','💯',
  '🔥','✨','💫','⭐','🎉','🎬','🍿','🍕','🍻','☕',
  '🎵','🎮','⚽','🏆','🚀','💀','👀','🤯','🤮','🤷',
];

// Grabador de voz dentro de un WebView (MediaRecorder + getUserMedia). Evita
// añadir un módulo nativo extra; la app ya trae react-native-webview.
const RECORDER_HTML = `<!doctype html><html><body><script>
let mediaRecorder = null, stream = null, chunks = [], startedAt = 0, cancelled = false;
function send(obj) { window.ReactNativeWebView.postMessage(JSON.stringify(obj)); }
async function start() {
  try {
    if (stream) stream.getTracks().forEach(function(t){t.stop();});
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    chunks = [];
    let mime = '';
    ['audio/webm;codecs=opus','audio/webm','audio/mp4'].some(function(c){
      if (window.MediaRecorder && MediaRecorder.isTypeSupported(c)) { mime = c; return true; }
      return false;
    });
    mediaRecorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    mediaRecorder.ondataavailable = function(e) {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };
    mediaRecorder.onstop = function() {
      const type = mediaRecorder.mimeType || 'audio/webm';
      const blob = new Blob(chunks, { type: type });
      try { stream.getTracks().forEach(function(t){t.stop();}); } catch (e) {}
      stream = null; mediaRecorder = null;
      if (cancelled || blob.size === 0) { send({ type: 'cancelled' }); return; }
      const reader = new FileReader();
      reader.onloadend = function() {
        const dataUrl = String(reader.result || '');
        const base64 = dataUrl.split(',')[1] || '';
        send({ type: 'stopped', base64: base64, mime: type, duration: (Date.now() - startedAt) / 1000 });
      };
      reader.readAsDataURL(blob);
    };
    cancelled = false;
    startedAt = Date.now();
    mediaRecorder.start();
    send({ type: 'started' });
  } catch (err) {
    send({ type: 'error', message: String((err && err.message) || err) });
  }
}
function stop(cancel) {
  cancelled = !!cancel;
  try { if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop(); }
  catch (e) { send({ type: 'cancelled' }); }
}
function onMessage(event) {
  let data;
  try { data = JSON.parse(event.data); } catch (e) { return; }
  if (data.action === 'start') start();
  else if (data.action === 'stop') stop(false);
  else if (data.action === 'cancel') stop(true);
}
document.addEventListener('message', onMessage);
window.addEventListener('message', onMessage);
</script></body></html>`;

interface RecorderWebViewHandle {
  postMessage: (data: string) => void;
}
// Los tipos genéricos de react-native-webview declaran WebView como FC sin ref
// aunque el componente real sí lo reenvía (forwardRef en la implementación por
// plataforma). Este alias recupera el tipo correcto para el grabador.
const RecorderWebView = WebView as unknown as ForwardRefExoticComponent<
  ComponentProps<typeof WebView> & RefAttributes<RecorderWebViewHandle>
>;

function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** Reproductor de notas de voz con el mismo audio nativo del navegador. */
function VoiceAttachment({
  url,
  duration,
}: {
  url: string;
  duration?: number;
}) {
  if (!/^https?:\/\//i.test(url)) return null;
  const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;height:100%;background:#171717;display:flex;align-items:center;justify-content:center;"><audio controls preload="metadata" src="${escapeHtml(url)}" style="width:100%;height:36px;"></audio></body></html>`;
  return (
    <View style={styles.audioWrap}>
      <WebView
        allowsInlineMediaPlayback
        containerStyle={styles.audioContainer}
        javaScriptEnabled={false}
        mediaPlaybackRequiresUserAction={false}
        originWhitelist={['*']}
        source={{ html }}
        style={styles.audioWebview}
      />
      {duration ? (
        <Typography color="muted" type="body-xs">
          Audio · {formatDuration(duration)}
        </Typography>
      ) : null}
    </View>
  );
}

/**
 * Chat de "Ver juntos" en la app: mensajes con imagen, reacciones rápidas y
 * adjuntos desde la galería. Los componentes de entrada son los de HeroUI
 * Native (`Input`, `Button`) como en el resto de la app.
 */
export function WatchPartyChatPanel({
  title,
  members,
  messages,
  ready,
  sending,
  error,
  onClose,
  onSend,
  onSendImages,
  onSendVoice,
  onToggleReaction,
  onReaction,
  onShare,
  floatingReactions,
}: {
  title: string;
  members: number;
  messages: WatchChatMessage[];
  ready: boolean;
  sending: boolean;
  error: string | null;
  onClose: () => void;
  onSend: (text: string) => Promise<boolean>;
  onSendImages: (
    files: { uri: string; name: string; type: string }[],
  ) => Promise<boolean>;
  onSendVoice?: (
    file: { uri: string; name: string; type: string },
    durationSec: number,
  ) => Promise<boolean>;
  onToggleReaction: (
    messageId: string,
    emoji: string,
    mine: boolean,
  ) => Promise<void>;
  /** Reacciones flotantes rápidas (misma fila de emojis que la web). */
  onReaction?: (emoji: string) => void;
  /** Solo para la pantalla de chat puro (en el player el overlay va sobre el vídeo). */
  floatingReactions?: { id: number; emoji: string }[];
  /** Presente solo para el host: comparte el enlace de la sala. */
  onShare?: () => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState('');
  const [pickerFor, setPickerFor] = useState<string | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const listRef = useRef<FlatList<WatchChatMessage>>(null);
  const recorderRef = useRef<RecorderWebViewHandle>(null);
  const recordStartedAtRef = useRef(0);

  // En Android edge-to-edge (y con el reproductor en pantalla completa) la
  // ventana no se encoge al abrir el teclado: medimos su altura y subimos el
  // panel lo justo para que el input quede SIEMPRE encima del teclado.
  useEffect(() => {
    const showEvent =
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent =
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const show = Keyboard.addListener(showEvent, (event) => {
      setKeyboardHeight(event.endCoordinates.height);
      setTimeout(() => {
        listRef.current?.scrollToEnd({ animated: true });
      }, 80);
    });
    const hide = Keyboard.addListener(hideEvent, () => {
      setKeyboardHeight(0);
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  useEffect(() => {
    if (!recording) return;
    const timer = setInterval(() => {
      setRecordSeconds(
        Math.max(0, (Date.now() - recordStartedAtRef.current) / 1000),
      );
    }, 250);
    return () => clearInterval(timer);
  }, [recording]);

  const handleSend = useCallback(async () => {
    const text = draft.trim();
    if (!text) return;
    setActionError(null);
    setDraft('');
    const ok = await onSend(text);
    if (!ok) {
      setDraft(text);
      setActionError(t('No se pudo enviar el mensaje.'));
    }
  }, [draft, onSend, t]);

  const handlePickImages = useCallback(async () => {
    setActionError(null);
    try {
      const permission =
        await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        setActionError(t('Permiso de galería denegado.'));
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        allowsMultipleSelection: true,
        mediaTypes: ['images'],
        quality: 0.85,
        selectionLimit: 4,
      });
      if (result.canceled) return;
      const files = result.assets.map((asset, index) => ({
        name: asset.fileName ?? `imagen-${Date.now()}-${index}.jpg`,
        type: asset.mimeType ?? 'image/jpeg',
        uri: asset.uri,
      }));
      const ok = await onSendImages(files);
      if (!ok) setActionError(t('No se pudieron subir las imágenes.'));
    } catch {
      setActionError(t('No se pudieron subir las imágenes.'));
    }
  }, [onSendImages, t]);

  const insertEmoji = useCallback((emoji: string) => {
    setDraft((current) => (current + emoji).slice(0, 500));
    setEmojiOpen(false);
  }, []);

  const startRecording = useCallback(async () => {
    if (!onSendVoice || recording || sending) return;
    setActionError(null);
    try {
      const permission = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
      );
      if (permission !== PermissionsAndroid.RESULTS.GRANTED) {
        setActionError(t('Permiso de micrófono denegado.'));
        return;
      }
    } catch {
      setActionError(t('No se pudo acceder al micrófono.'));
      return;
    }
    recordStartedAtRef.current = Date.now();
    setRecordSeconds(0);
    setRecording(true);
    recorderRef.current?.postMessage(JSON.stringify({ action: 'start' }));
  }, [onSendVoice, recording, sending, t]);

  const stopRecording = useCallback((cancel: boolean) => {
    recorderRef.current?.postMessage(
      JSON.stringify({ action: cancel ? 'cancel' : 'stop' }),
    );
    if (cancel) {
      setRecording(false);
      setRecordSeconds(0);
    }
  }, []);

  const handleRecorderMessage = useCallback(
    async (event: { nativeEvent: { data: string } }) => {
      let payload: {
        type?: string;
        base64?: string;
        mime?: string;
        duration?: number;
        message?: string;
      };
      try {
        payload = JSON.parse(event.nativeEvent.data);
      } catch {
        return;
      }
      if (payload.type === 'error') {
        setRecording(false);
        setRecordSeconds(0);
        setActionError(t('No se pudo acceder al micrófono.'));
        return;
      }
      if (payload.type === 'cancelled') {
        setRecording(false);
        setRecordSeconds(0);
        return;
      }
      if (payload.type !== 'stopped' || !onSendVoice) return;
      setRecording(false);
      setRecordSeconds(0);
      if (!payload.base64) {
        setActionError(t('No se pudo enviar el audio.'));
        return;
      }
      try {
        const mime = (payload.mime ?? 'audio/webm').split(';')[0];
        const extension = mime.includes('mp4')
          ? 'm4a'
          : mime.includes('ogg')
            ? 'ogg'
            : 'webm';
        const name = `voice-${Date.now()}.${extension}`;
        const uri = `${FileSystem.cacheDirectory ?? ''}${name}`;
        await FileSystem.writeAsStringAsync(uri, payload.base64, {
          encoding: FileSystem.EncodingType.Base64,
        });
        const ok = await onSendVoice(
          { uri, name, type: mime },
          Math.max(1, Math.round(payload.duration ?? 1)),
        );
        if (!ok) setActionError(t('No se pudo enviar el audio.'));
      } catch {
        setActionError(t('No se pudo enviar el audio.'));
      }
    },
    [onSendVoice, t],
  );

  return (
    <View
      style={[
        styles.root,
        keyboardHeight > 0 && { paddingBottom: keyboardHeight + 12 },
      ]}
    >
      <SafeAreaView
        edges={keyboardHeight > 0 ? ['top'] : ['top', 'bottom']}
        style={styles.safe}
      >
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Typography numberOfLines={1} type="body-sm" weight="semibold">
            {title}
          </Typography>
          <Typography color="muted" type="body-xs">
            {t('{{count}} personas en la sala', { count: members })}
          </Typography>
        </View>
        {onShare ? (
          <Pressable hitSlop={8} onPress={onShare} style={styles.close}>
            <Share2 color="#e5e7eb" size={18} />
          </Pressable>
        ) : null}
        <Pressable hitSlop={8} onPress={onClose} style={styles.close}>
          <X color="#e5e7eb" size={18} />
        </Pressable>
      </View>

      {error ? (
        <Typography
          align="center"
          color="muted"
          style={styles.notice}
          type="body-xs"
        >
          {error}
        </Typography>
      ) : !ready ? (
        <View style={styles.skeletons}>
          {[0, 1, 2, 3, 4, 5].map((index) => (
            <View key={index} style={styles.skeletonRow}>
              <Skeleton style={{ borderRadius: 999, height: 24, width: 24 }} />
              <View style={{ flex: 1, gap: 6 }}>
                <Skeleton style={{ borderRadius: 4, height: 10, width: 90 }} />
                <Skeleton
                  style={{
                    borderRadius: 8,
                    height: 14,
                    width: index % 2 === 0 ? '85%' : '65%',
                  }}
                />
              </View>
            </View>
          ))}
        </View>
      ) : (
        <FlatList
          contentContainerStyle={styles.list}
          data={messages}
          keyExtractor={(item) => item.id}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={
            <Typography align="center" color="muted" type="body-xs">
              {t('Aún no hay mensajes. Escribe el primero.')}
            </Typography>
          }
          onContentSizeChange={() =>
            listRef.current?.scrollToEnd({ animated: true })
          }
          ref={listRef}
          renderItem={({ item }) => (
            <MessageRow
              message={item}
              onTogglePicker={() =>
                setPickerFor((current) =>
                  current === item.id ? null : item.id,
                )
              }
              onToggleReaction={(emoji, mine) =>
                void onToggleReaction(item.id, emoji, mine)
              }
              pickerOpen={pickerFor === item.id}
            />
          )}
          style={{ flex: 1 }}
        />
      )}

      {ready && onReaction ? (
        <View style={styles.quickRow}>
          {QUICK_REACTIONS.map((emoji) => (
            <Pressable
              accessibilityLabel={t('Reaccionar {{emoji}}', { emoji })}
              accessibilityRole="button"
              key={emoji}
              onPress={() => onReaction(emoji)}
              style={styles.quickEmoji}
            >
              <Typography style={{ fontSize: 20 }}>{emoji}</Typography>
            </Pressable>
          ))}
        </View>
      ) : null}

      {actionError ? (
        <Typography
          align="center"
          color="muted"
          style={styles.composerError}
          type="body-xs"
        >
          {actionError}
        </Typography>
      ) : null}

      {floatingReactions && floatingReactions.length > 0 ? (
        <View pointerEvents="none" style={styles.floatingOverlay}>
          {floatingReactions.map((reaction) => (
            <View key={reaction.id} style={styles.floatingChip}>
              <Typography style={{ fontSize: 22 }}>{reaction.emoji}</Typography>
            </View>
          ))}
        </View>
      ) : null}

      <View style={{ flexGrow: 0 }}>
        {recording ? (
          <View style={styles.composer}>
            <View style={styles.recordingPill}>
              <View style={styles.recordingDot} />
              <Typography type="body-sm" style={{ fontVariant: ['tabular-nums'] }}>
                {formatDuration(recordSeconds)}
              </Typography>
              <Typography color="muted" numberOfLines={1} style={{ flex: 1 }} type="body-xs">
                {t('Grabando audio…')}
              </Typography>
              <Pressable
                accessibilityLabel={t('Cancelar audio')}
                onPress={() => stopRecording(true)}
                style={styles.recordingAction}
              >
                <X color="#e5e7eb" size={16} />
              </Pressable>
              <Pressable
                accessibilityLabel={t('Enviar audio')}
                onPress={() => stopRecording(false)}
                style={styles.sendButton}
              >
                <Send color="#fff" size={15} />
              </Pressable>
            </View>
          </View>
        ) : (
          <View style={styles.composer}>
            <Pressable
              accessibilityLabel={t('Adjuntar')}
              accessibilityRole="button"
              disabled={!ready || sending}
              onPress={() => void handlePickImages()}
              style={[
                styles.composerButton,
                (!ready || sending) && styles.composerButtonDisabled,
              ]}
            >
              <ImagePlus color="#e5e7eb" size={19} />
            </Pressable>
            <View style={styles.inputBox}>
              <Input
                multiline
                onChangeText={setDraft}
                placeholder={t('Escribe un mensaje')}
                placeholderTextColor="#6b7280"
                style={[
                  styles.input,
                  { paddingRight: onSendVoice ? 84 : 46 },
                ]}
                value={draft}
              />
              {/* Emoji y micrófono van DENTRO del campo, como en la web. */}
              <View style={styles.inputIcons}>
                {onSendVoice ? (
                  <Pressable
                    accessibilityLabel={t('Grabar audio')}
                    accessibilityRole="button"
                    disabled={!ready || sending}
                    hitSlop={6}
                    onPress={() => void startRecording()}
                    style={styles.inputIconButton}
                  >
                    <Mic color="#a3a3a3" size={18} />
                  </Pressable>
                ) : null}
                <Pressable
                  accessibilityLabel={t('Emojis')}
                  accessibilityRole="button"
                  disabled={!ready || sending}
                  hitSlop={6}
                  onPress={() => setEmojiOpen(true)}
                  style={styles.inputIconButton}
                >
                  <SmilePlus color="#a3a3a3" size={18} />
                </Pressable>
              </View>
            </View>
            <Pressable
              accessibilityLabel={t('Enviar')}
              accessibilityRole="button"
              disabled={!draft.trim() || sending}
              onPress={() => void handleSend()}
              style={[
                styles.sendButton,
                (!draft.trim() || sending) && styles.composerButtonDisabled,
              ]}
            >
              <Send color="#fff" size={18} />
            </Pressable>
          </View>
        )}
      </View>

      {/* Grabador oculto: graba con MediaRecorder dentro de un WebView y manda
          el audio en base64 para subirlo como nota de voz. */}
      <RecorderWebView
        ref={recorderRef}
        containerStyle={styles.hiddenRecorder}
        javaScriptEnabled
        mediaPlaybackRequiresUserAction={false}
        onMessage={(event) => void handleRecorderMessage(event)}
        originWhitelist={['*']}
        source={{ html: RECORDER_HTML, baseUrl: 'https://onevid.hackw.tech' }}
        style={styles.hiddenRecorderInner}
      />

      <Modal
        animationType="fade"
        onRequestClose={() => setEmojiOpen(false)}
        statusBarTranslucent
        transparent
        visible={emojiOpen}
      >
        <View style={styles.emojiRoot}>
          <Pressable
            accessibilityLabel={t('Cerrar')}
            onPress={() => setEmojiOpen(false)}
            style={StyleSheet.absoluteFill}
          />
          <SafeAreaView edges={['bottom']} style={styles.emojiSheet}>
            <View style={styles.emojiHeader}>
              <Typography type="h5" weight="bold">
                {t('Emojis')}
              </Typography>
              <Pressable
                accessibilityLabel={t('Cerrar')}
                onPress={() => setEmojiOpen(false)}
                style={styles.close}
              >
                <X color="#e5e7eb" size={18} />
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={styles.emojiGrid}>
              {DRAFT_EMOJIS.map((emoji) => (
                <Pressable
                  key={emoji}
                  onPress={() => insertEmoji(emoji)}
                  style={styles.emojiCell}
                >
                  <Typography style={{ fontSize: 26 }}>{emoji}</Typography>
                </Pressable>
              ))}
            </ScrollView>
          </SafeAreaView>
        </View>
      </Modal>
      </SafeAreaView>
    </View>
  );
}

function MessageRow({
  message,
  pickerOpen,
  onTogglePicker,
  onToggleReaction,
}: {
  message: WatchChatMessage;
  pickerOpen: boolean;
  onTogglePicker: () => void;
  onToggleReaction: (emoji: string, mine: boolean) => void;
}) {
  const initials = message.userName.slice(0, 1).toUpperCase();
  const time = new Date(message.createdAt).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });

  return (
    <Pressable onPress={onTogglePicker} style={styles.message}>
      {message.avatar ? (
        <Image source={avatarSource(message.avatar)} style={styles.avatar} />
      ) : message.userImage ? (
        <Image source={{ uri: message.userImage }} style={styles.avatar} />
      ) : (
        <View style={[styles.avatar, styles.avatarFallback]}>
          <Typography type="body-xs" weight="semibold">
            {initials}
          </Typography>
        </View>
      )}
      <View style={{ flex: 1, gap: 4 }}>
        <View style={styles.messageHead}>
          <Typography numberOfLines={1} type="body-xs" weight="semibold">
            {message.userName}
          </Typography>
          <Typography color="muted" type="body-xs">
            {time}
          </Typography>
        </View>

        {message.text ? (
          <Typography type="body-sm">{message.text}</Typography>
        ) : null}

        {message.attachments.map((attachment, index) => {
          const isAudio =
            attachment.type === 'voice' ||
            attachment.type === 'audio' ||
            Boolean(
              attachment.assetUrl && attachment.type.startsWith('audio'),
            );
          if (isAudio && attachment.assetUrl) {
            return (
              <VoiceAttachment
                duration={attachment.duration}
                key={`${message.id}-${index}`}
                url={attachment.assetUrl}
              />
            );
          }
          return attachment.imageUrl || attachment.assetUrl ? (
            <Image
              contentFit="cover"
              key={`${message.id}-${index}`}
              source={{ uri: attachment.imageUrl ?? attachment.assetUrl }}
              style={styles.attachment}
            />
          ) : null;
        })}

        {message.reactions.length > 0 ? (
          <View style={styles.reactions}>
            {message.reactions.map((reaction) => (
              <Pressable
                key={reaction.emoji}
                onPress={() => onToggleReaction(reaction.emoji, reaction.mine)}
                style={[
                  styles.reactionChip,
                  reaction.mine && styles.reactionChipMine,
                ]}
              >
                <Typography type="body-xs">
                  {reaction.emoji} {reaction.count}
                </Typography>
              </Pressable>
            ))}
          </View>
        ) : null}

        {pickerOpen ? (
          <View style={styles.reactions}>
            {MESSAGE_REACTIONS.map(({ emoji }) => {
              const mine =
                message.reactions.find((item) => item.emoji === emoji)?.mine ??
                false;
              return (
                <Pressable
                  key={emoji}
                  onPress={() => onToggleReaction(emoji, mine)}
                  style={[
                    styles.reactionChip,
                    mine && styles.reactionChipMine,
                  ]}
                >
                  <Typography type="body-sm">{emoji}</Typography>
                </Pressable>
              );
            })}
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { backgroundColor: '#0A0A0A', flex: 1 },
  safe: { flex: 1 },
  header: {
    alignItems: 'center',
    borderBottomColor: '#1f1f22',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  notice: { paddingHorizontal: 24, paddingTop: 24 },
  skeletons: { flex: 1, gap: 16, padding: 16 },
  skeletonRow: { flexDirection: 'row', gap: 8 },
  list: { flexGrow: 1, gap: 12, padding: 16 },
  message: { flexDirection: 'row', gap: 8 },
  messageHead: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  avatar: {
    backgroundColor: '#1f1f22',
    borderRadius: 999,
    height: 24,
    width: 24,
  },
  avatarFallback: { alignItems: 'center', justifyContent: 'center' },
  attachment: { borderRadius: 12, height: 160, width: 220 },
  reactions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  reactionChip: {
    backgroundColor: '#1f1f22',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  reactionChipMine: { backgroundColor: 'rgba(79,157,255,0.25)' },
  quickRow: {
    alignItems: 'center',
    borderTopColor: '#1f1f22',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  quickEmoji: { paddingHorizontal: 4, paddingVertical: 2 },
  composerError: { paddingHorizontal: 16, paddingBottom: 4 },
  floatingOverlay: {
    alignItems: 'center',
    bottom: 120,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    justifyContent: 'center',
    left: 16,
    position: 'absolute',
    right: 16,
    zIndex: 20,
  },
  floatingChip: {
    backgroundColor: 'rgba(23,23,23,0.85)',
    borderColor: 'rgba(255,255,255,0.15)',
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  composer: {
    alignItems: 'flex-end',
    borderTopColor: '#1f1f22',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  composerButton: {
    alignItems: 'center',
    backgroundColor: '#1f1f22',
    borderRadius: 24,
    height: 48,
    justifyContent: 'center',
    width: 48,
  },
  sendButton: {
    alignItems: 'center',
    backgroundColor: '#2563eb',
    borderRadius: 24,
    height: 48,
    justifyContent: 'center',
    width: 48,
  },
  composerButtonDisabled: { opacity: 0.4 },
  inputBox: {
    flex: 1,
    justifyContent: 'center',
    minHeight: 48,
    position: 'relative',
  },
  inputIcons: {
    alignItems: 'center',
    bottom: 0,
    flexDirection: 'row',
    gap: 2,
    position: 'absolute',
    right: 8,
    top: 0,
  },
  inputIconButton: {
    alignItems: 'center',
    height: 48,
    justifyContent: 'center',
    width: 34,
  },
  recordingPill: {
    alignItems: 'center',
    backgroundColor: '#1f1f22',
    borderRadius: 999,
    flex: 1,
    flexDirection: 'row',
    gap: 8,
    minHeight: 40,
    paddingHorizontal: 12,
  },
  recordingDot: {
    backgroundColor: '#ef4444',
    borderRadius: 999,
    height: 8,
    width: 8,
  },
  recordingAction: {
    alignItems: 'center',
    height: 28,
    justifyContent: 'center',
    width: 28,
  },
  hiddenRecorder: {
    flex: 0,
    height: 1,
    left: -10,
    opacity: 0,
    position: 'absolute',
    top: -10,
    width: 1,
  },
  hiddenRecorderInner: { flex: 1 },
  audioWrap: {
    alignSelf: 'flex-start',
    gap: 4,
  },
  audioContainer: {
    borderRadius: 12,
    height: 44,
    overflow: 'hidden',
    width: 230,
  },
  audioWebview: {
    backgroundColor: '#171717',
    flex: 1,
  },
  emojiRoot: {
    backgroundColor: 'rgba(0,0,0,0.55)',
    flex: 1,
    justifyContent: 'flex-end',
  },
  emojiSheet: {
    backgroundColor: '#141414',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    maxHeight: '62%',
    paddingTop: 10,
  },
  emojiHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingBottom: 8,
    paddingHorizontal: 16,
  },
  emojiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingBottom: 16,
    paddingHorizontal: 8,
  },
  emojiCell: {
    alignItems: 'center',
    height: 48,
    justifyContent: 'center',
    width: '12.5%',
  },
  input: {
    backgroundColor: '#171717',
    borderRadius: 24,
    color: '#e5e7eb',
    fontSize: 14,
    maxHeight: 120,
    minHeight: 48,
    textAlignVertical: 'center',
  },
  close: {
    alignItems: 'center',
    backgroundColor: '#1f1f22',
    borderRadius: 999,
    height: 30,
    justifyContent: 'center',
    width: 30,
  },
});
