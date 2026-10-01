import type { TextStore, MediaStore, StorageBackend } from './types.ts';
import { localTextStore, localMediaStore } from './local.ts';
import { s3TextStore, s3MediaStore } from './s3.ts';
import { mirrored } from './mirror.ts';

export type { TextStore, MediaStore, StorageBackend } from './types.ts';
export { STORAGE_ROOT } from './local.ts';

function readBackend(envVar: string): StorageBackend {
  const value = process.env[envVar];
  return value === 's3' ? value : 'local';
}

// Mirrored: inside a generation run, writes also land in its saved adventure, and inside a
// generation step the files they create are journalled to the plain text store (mirror.ts).
const rawTextStores: Record<StorageBackend, TextStore> = { local: localTextStore, s3: s3TextStore };
const rawTextStore = () => rawTextStores[readBackend('STORAGE_TEXT_BACKEND')];
const textStores: Record<StorageBackend, TextStore> = { local: mirrored(localTextStore, 'text', rawTextStore), s3: mirrored(s3TextStore, 'text', rawTextStore) };
const mediaStores: Record<StorageBackend, MediaStore> = { local: mirrored(localMediaStore, 'media', rawTextStore), s3: mirrored(s3MediaStore, 'media', rawTextStore) };

export function getTextStore(): TextStore {
  return textStores[readBackend('STORAGE_TEXT_BACKEND')];
}

export function getMediaStore(): MediaStore {
  return mediaStores[readBackend('STORAGE_MEDIA_BACKEND')];
}
