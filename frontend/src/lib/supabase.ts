import { createClient } from '@supabase/supabase-js';
import type { CloudContact, CloudEntity, CloudPublicKey, CloudSnapshot } from '../auth/cloudSync';
import type { PracticeProgress } from '../features/lessons/practiceProgress';
import type { LockedKey } from '../keyring/vault';

function configuredClient() {
  const url = import.meta.env.VITE_SUPABASE_URL;
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;

  try {
    return createClient(url, key, {
      auth: {
        flowType: 'pkce',
        detectSessionInUrl: /^\/account\/?$/.test(window.location.pathname),
      },
    });
  } catch {
    return null;
  }
}

const supabase = configuredClient();
export const auth = supabase?.auth ?? null;

const SYNC_COLUMNS = 'id,name,n,e,fingerprint,revision,updated_at,deleted_at';

export async function loadCloudSnapshot(accountId: string, signal?: AbortSignal) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const [keys, contacts, progress] = await Promise.all([
    supabase
      .from('public_keys')
      .select(SYNC_COLUMNS)
      .eq('user_id', accountId)
      .abortSignal(signal ?? new AbortController().signal),
    supabase
      .from('contacts')
      .select(`${SYNC_COLUMNS},verified`)
      .eq('user_id', accountId)
      .abortSignal(signal ?? new AbortController().signal),
    supabase
      .from('exam_progress')
      .select('user_id,progress,revision,updated_at,deleted_at')
      .eq('user_id', accountId)
      .abortSignal(signal ?? new AbortController().signal)
      .maybeSingle(),
  ]);
  if (keys.error) throw keys.error;
  if (contacts.error) throw contacts.error;
  if (progress.error) throw progress.error;
  return {
    publicKeys: (keys.data ?? []) as unknown as CloudSnapshot['publicKeys'],
    contacts: (contacts.data ?? []) as unknown as CloudSnapshot['contacts'],
    practiceProgress: progress.data as unknown as CloudSnapshot['practiceProgress'],
  } satisfies CloudSnapshot;
}

export async function insertCloudPublicKey(accountId: string, value: CloudPublicKey) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase
    .from('public_keys')
    .insert({ ...value, user_id: accountId })
    .select(SYNC_COLUMNS)
    .maybeSingle();
  if (error) throw error;
  return data as unknown as CloudEntity<CloudPublicKey> | null;
}

export async function updateCloudPublicKeyIfRevision(
  accountId: string,
  id: string,
  revision: number,
  value: Omit<CloudPublicKey, 'id'> & { deleted_at: string | null },
) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase
    .from('public_keys')
    .update(value)
    .eq('user_id', accountId)
    .eq('id', id)
    .eq('revision', revision)
    .select(SYNC_COLUMNS)
    .maybeSingle();
  if (error) throw error;
  return data as unknown as CloudEntity<CloudPublicKey> | null;
}

export async function insertCloudContact(accountId: string, value: CloudContact) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase
    .from('contacts')
    .insert({ ...value, user_id: accountId })
    .select(`${SYNC_COLUMNS},verified`)
    .maybeSingle();
  if (error) throw error;
  return data as unknown as CloudEntity<CloudContact> | null;
}

export async function updateCloudContactIfRevision(
  accountId: string,
  id: string,
  revision: number,
  value: Omit<CloudContact, 'id'> & { deleted_at: string | null },
) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase
    .from('contacts')
    .update(value)
    .eq('user_id', accountId)
    .eq('id', id)
    .eq('revision', revision)
    .select(`${SYNC_COLUMNS},verified`)
    .maybeSingle();
  if (error) throw error;
  return data as unknown as CloudEntity<CloudContact> | null;
}

export async function insertCloudPracticeProgress(accountId: string, progress: PracticeProgress) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase
    .from('exam_progress')
    .insert({ user_id: accountId, progress })
    .select('user_id,progress,revision,updated_at,deleted_at')
    .maybeSingle();
  if (error) throw error;
  return data as unknown as CloudSnapshot['practiceProgress'];
}

export async function updateCloudPracticeProgressIfRevision(
  accountId: string,
  revision: number,
  progress: PracticeProgress,
  deletedAt: string | null,
) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase
    .from('exam_progress')
    .update({ progress, deleted_at: deletedAt })
    .eq('user_id', accountId)
    .eq('revision', revision)
    .select('user_id,progress,revision,updated_at,deleted_at')
    .maybeSingle();
  if (error) throw error;
  return data as unknown as CloudSnapshot['practiceProgress'];
}

export async function readCloudProfile(accountId: string, signal: AbortSignal) {
  if (!supabase) throw new Error('Supabase is not configured.');
  return supabase
    .from('profiles')
    .select('sync_enabled, data_deleted_at')
    .eq('user_id', accountId)
    .abortSignal(signal)
    .maybeSingle();
}

export async function deleteCloudApplicationData(accessToken: string) {
  if (!supabase) throw new Error('Supabase is not configured.');
  return supabase.rpc('delete_my_data').setHeader('Authorization', `Bearer ${accessToken}`);
}

export async function shareKeys(
  accountId: string,
  create?: { name: string; n: string; e: string; fingerprint: string },
  revoke?: string,
) {
  if (!supabase) throw new Error('Online sharing is unavailable.');
  if (create) {
    const slug = Array.from(crypto.getRandomValues(new Uint8Array(24)), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
    const { error } = await supabase
      .from('shared_keys')
      .insert({ ...create, id: crypto.randomUUID(), slug, user_id: accountId });
    if (error) throw error;
    return slug;
  }
  if (revoke) {
    const { error } = await supabase
      .from('shared_keys')
      .update({ revoked_at: new Date().toISOString() })
      .eq('user_id', accountId)
      .eq('slug', revoke)
      .select('slug')
      .single();
    if (error) throw error;
  }
  return null;
}

export async function listSharedKeys(accountId: string) {
  if (!supabase) throw new Error('Online sharing is unavailable.');
  const { data, error } = await supabase
    .from('shared_keys')
    .select('slug,name,fingerprint')
    .eq('user_id', accountId)
    .is('revoked_at', null)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data as { slug: string; name: string; fingerprint: string }[];
}

export async function lookupSharedKey(slug: string, signal: AbortSignal) {
  if (!supabase) throw new Error('Online sharing is unavailable.');
  const { data, error } = await supabase
    .rpc('get_shared_key', { share_slug: slug })
    .setHeader('Cache-Control', 'no-store')
    .abortSignal(signal)
    .maybeSingle();
  if (error) throw error;
  return data as { name: string; n: string; e: string; fingerprint: string } | null;
}

// private keys saved by the user, already encrypted in the browser
export async function listLockedKeys(accountId: string) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase
    .from('encrypted_keys')
    .select('fingerprint')
    .eq('user_id', accountId);
  if (error) throw error;
  return (data as { fingerprint: string }[]).map((row) => row.fingerprint);
}

export async function readLockedKey(accountId: string, fingerprint: string) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase
    .from('encrypted_keys')
    .select('fingerprint,salt,iv,ciphertext,iterations')
    .eq('user_id', accountId)
    .eq('fingerprint', fingerprint)
    .maybeSingle();
  if (error) throw error;
  return data as LockedKey | null;
}

export async function saveLockedKey(accountId: string, locked: LockedKey) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase
    .from('encrypted_keys')
    .upsert({ ...locked, user_id: accountId }, { onConflict: 'user_id,fingerprint' });
  if (error) throw error;
}

export async function deleteLockedKey(accountId: string, fingerprint: string) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase
    .from('encrypted_keys')
    .delete()
    .eq('user_id', accountId)
    .eq('fingerprint', fingerprint);
  if (error) throw error;
}

// whether other devices can see this key at all
export async function isKeyListed(accountId: string, fingerprint: string) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase
    .from('public_keys')
    .select('id')
    .eq('user_id', accountId)
    .eq('fingerprint', fingerprint)
    .is('deleted_at', null)
    .limit(1);
  if (error) throw error;
  return data.length > 0;
}
