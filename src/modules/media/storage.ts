import { mkdir, rm, writeFile } from 'node:fs/promises';
import { createClient } from '@supabase/supabase-js';
import { env } from '../../config/env.ts';

export interface Storage {
  save(key: string, data: Buffer, mime: string): Promise<string>;
  remove(key: string): Promise<void>;
}
export const LOCAL_MEDIA_DIR = env.NODE_ENV === 'test' ? 'storage-dev/test-media' : 'storage-dev/media';

/** Development only: files on disk, served by the API itself. */
const local: Storage = {
  save: async (key, data) => {
    await mkdir(LOCAL_MEDIA_DIR, { recursive: true });
    await writeFile(`${LOCAL_MEDIA_DIR}/${key}`, data);
    return `/api/v1/media/${key}`;
  },
  remove: (key) => rm(`${LOCAL_MEDIA_DIR}/${key}`, { force: true }),
};

/** Public-read bucket; only the backend's secret key can write to it. */
function supabase(): Storage {
  const bucket = createClient(env.SUPABASE_URL ?? '', env.SUPABASE_SECRET_KEY ?? '', { auth: { persistSession: false, autoRefreshToken: false } }).storage.from(env.SUPABASE_MEDIA_BUCKET);
  return {
    save: async (key, data, contentType) => {
      const { error } = await bucket.upload(key, data, { contentType, cacheControl: '31536000', upsert: false });
      if (error) throw error;
      return bucket.getPublicUrl(key).data.publicUrl;
    },
    remove: async (key) => {
      const { error } = await bucket.remove([key]);
      if (error) throw error;
    },
  };
}
export const storage = env.STORAGE_DRIVER === 'supabase' ? supabase() : local;
