import {
  MAX_ENVELOPE_CHARS,
  MAX_FILE_BYTES,
  parseEnvelope,
  type FileMetadata,
} from '../../engine/encoding';
import {
  capabilities,
  openHybrid,
  sealHybrid,
  type KnownSender,
  type SignatureResult,
} from '../../engine/rsa';
import type { PrivateKey, PublicKey } from '../../engine/math';

export const FILE_FAILURE = 'Decryption failed. Check the key and ciphertext.';

const MAX_NAME = 180;

/** Cuts a long name but keeps a normal extension such as .pdf. */
function shorten(name: string): string {
  if (name.length <= MAX_NAME) return name;
  const dot = name.lastIndexOf('.');
  const extension = dot > 0 && name.length - dot <= 20 ? name.slice(dot) : '';
  const stem = name
    .slice(0, MAX_NAME - extension.length)
    // never leave half of a two-part character behind
    .replace(/[\ud800-\udbff]$/, '')
    .replace(/[. ]+$/, '');
  return stem + extension;
}

/** Names are untrusted even after authentication: never use paths, devices or bidi controls. */
export function downloadName(name: string): string {
  const leaf = name.split(/[\\/]/).pop() ?? '';
  const cleaned = shorten(
    leaf.replace(/[<>:"|?*\u202a-\u202e\u2066-\u2069]/g, '_').replace(/[. ]+$/g, ''),
  );
  return !cleaned ||
    /^\.+$/.test(cleaned) ||
    /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(cleaned)
    ? 'download.bin'
    : Array.from(cleaned, (char) =>
        char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 ? '_' : char,
      ).join('');
}

export function checkFileSize(size: number) {
  if (!Number.isSafeInteger(size) || size < 0 || size > MAX_FILE_BYTES)
    throw new Error('Choose a file of at most 25 MiB.');
}

export type FileJob =
  | { type: 'seal'; key: PublicKey; bytes: Uint8Array; file: FileMetadata; signer?: PrivateKey }
  | { type: 'open'; envelope: string; keys: PrivateKey[]; senders: KnownSender[] };
export type FileResult =
  | {
      type: 'sealed';
      envelope: string;
      size: number;
      elapsedMs: number;
      rsaMs: number;
      aesMs: number;
      rsaOnlyEstimateMs: number;
      publicTrace?: {
        nonce: string;
        wrappedKey: string;
        ciphertextPrefix: string;
        ciphertextChars: number;
      };
    }
  | {
      type: 'opened';
      bytes: Uint8Array;
      file: FileMetadata;
      signature: SignatureResult;
      elapsedMs: number;
    };

export async function runFileJob(job: FileJob): Promise<FileResult> {
  const start = performance.now();
  if (job.type === 'seal') {
    checkFileSize(job.bytes.length);
    if (job.file.size !== job.bytes.length) throw new Error('File size mismatch.');
    const caps = capabilities(job.key);
    const result = await sealHybrid(
      job.key,
      { type: 'file', data: job.bytes, file: job.file },
      job.signer,
    );
    return {
      type: 'sealed',
      envelope: result.envelope,
      size: job.bytes.length,
      elapsedMs: performance.now() - start,
      rsaMs: result.timings.rsaMs,
      aesMs: result.timings.aesMs,
      rsaOnlyEstimateMs: Math.ceil(job.bytes.length / caps.oaepMaxBytes) * result.timings.rsaMs,
      publicTrace: {
        nonce: result.value.nonce,
        wrappedKey: result.value.wrappedKey,
        ciphertextPrefix: result.value.ciphertext.slice(0, 96),
        ciphertextChars: result.value.ciphertext.length,
      },
    };
  }
  if (job.envelope.length > MAX_ENVELOPE_CHARS) throw new Error('The envelope file is too large.');
  // Format errors remain explicit. Authenticated-field changes share one decryption error.
  const value = parseEnvelope(job.envelope.trim());
  if (value.kind !== 'hybrid' || value.contentType !== 'file')
    throw new Error('Choose a hybrid file envelope, not a text message.');
  try {
    const result = await openHybrid(value, job.keys, job.senders);
    if (!result.file) throw new Error();
    return {
      type: 'opened',
      bytes: result.bytes,
      file: { ...result.file, name: downloadName(result.file.name) },
      signature: result.signature,
      elapsedMs: performance.now() - start,
    };
  } catch {
    throw new Error(FILE_FAILURE);
  }
}
