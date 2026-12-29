import * as FileSystem from 'expo-file-system/legacy';
import { createSha256, decodeBase64 } from './sha256';

/** 512 KiB por lectura: suficiente para no cargar el APK entero en memoria. */
const CHUNK_SIZE = 512 * 1024;

/**
 * Calcula el SHA-256 de un archivo local leyéndolo por rangos con
 * `expo-file-system/legacy` y actualizando el hash de forma incremental.
 */
export async function sha256File(uri: string): Promise<string> {
  const info = await FileSystem.getInfoAsync(uri);
  if (!info.exists || info.isDirectory) {
    throw new Error('No se pudo leer el archivo descargado.');
  }
  const hash = createSha256();
  const size = info.size;
  for (let position = 0; position < size; position += CHUNK_SIZE) {
    const length = Math.min(CHUNK_SIZE, size - position);
    const base64 = await FileSystem.readAsStringAsync(uri, {
      encoding: 'base64',
      position,
      length,
    });
    hash.update(decodeBase64(base64));
  }
  return hash.digestHex();
}
