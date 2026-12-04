// RSA keys in the standard PEM files that OpenSSL and other tools use.
// public: SubjectPublicKeyInfo ("BEGIN PUBLIC KEY"), private: PKCS#8 ("BEGIN PRIVATE KEY").
// the older PKCS#1 forms ("BEGIN RSA ... KEY") can be read too
import { inverse, type PrivateKey, type PublicKey } from '../math';
import { concat, fromBase64, toBase64 } from '../encoding';

export type PemKey =
  | { kind: 'public'; n: bigint; e: bigint }
  | { kind: 'pair'; n: bigint; e: bigint; d: bigint; p: bigint; q: bigint };

const MAX_PEM_CHARS = 16 * 1024;
const SEQUENCE = 0x30,
  INTEGER = 0x02,
  BIT_STRING = 0x03,
  OCTET_STRING = 0x04;
// the identifier for rsaEncryption (1.2.840.113549.1.1.1) followed by NULL
const RSA_ALGORITHM = Uint8Array.from([
  0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00,
]);

// writing DER: every value is a tag, a length and the content
function tlv(tag: number, content: Uint8Array): Uint8Array {
  const length: number[] = [];
  if (content.length < 128) length.push(content.length);
  else {
    for (let rest = content.length; rest > 0; rest >>= 8) length.unshift(rest & 0xff);
    length.unshift(0x80 | length.length);
  }
  return concat(Uint8Array.from([tag, ...length]), content);
}
function integer(value: bigint): Uint8Array {
  let hex = value.toString(16);
  if (hex.length % 2) hex = `0${hex}`;
  // a leading zero byte keeps the number positive
  if (parseInt(hex.slice(0, 2), 16) >= 128) hex = `00${hex}`;
  return tlv(
    INTEGER,
    Uint8Array.from(hex.match(/../g)!, (byte) => parseInt(byte, 16)),
  );
}
const sequence = (...parts: Uint8Array[]) => tlv(SEQUENCE, concat(...parts));

function wrap(label: string, der: Uint8Array): string {
  const lines = toBase64(der).match(/.{1,64}/g)!;
  return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----\n`;
}

// a public key file only holds n and e
export function publicPem(key: PublicKey): string {
  const rsa = sequence(integer(key.n), integer(key.e));
  return wrap(
    'PUBLIC KEY',
    sequence(RSA_ALGORITHM, tlv(BIT_STRING, concat(Uint8Array.of(0), rsa))),
  );
}

// a private key file holds all the numbers, including the CRT ones
export function privatePem(key: PrivateKey): string {
  const { n, e, d, p, q } = key;
  const rsa = sequence(
    ...[0n, n, e, d, p, q, d % (p - 1n), d % (q - 1n), inverse(q, p)].map(integer),
  );
  return wrap('PRIVATE KEY', sequence(integer(0n), RSA_ALGORITHM, tlv(OCTET_STRING, rsa)));
}

// reading DER, checking every length against what is really there
type Node = { tag: number; content: Uint8Array };
function read(bytes: Uint8Array): Node[] {
  const nodes: Node[] = [];
  let at = 0;
  while (at < bytes.length) {
    const tag = bytes[at++];
    let length = bytes[at++];
    if (length === undefined) throw new Error('cut short');
    if (length & 0x80) {
      const count = length & 0x7f;
      if (count < 1 || count > 3) throw new Error('bad length');
      length = 0;
      for (let i = 0; i < count; i++) length = length * 256 + bytes[at++];
    }
    if (!Number.isInteger(length) || at + length > bytes.length) throw new Error('cut short');
    nodes.push({ tag, content: bytes.subarray(at, at + length) });
    at += length;
  }
  return nodes;
}
function expect(node: Node | undefined, tag: number): Uint8Array {
  if (!node || node.tag !== tag) throw new Error('unexpected structure');
  return node.content;
}
function numbers(der: Uint8Array): bigint[] {
  const [outer] = read(der);
  return read(expect(outer, SEQUENCE)).map((node) => {
    const content = expect(node, INTEGER);
    if (!content.length || content[0] >= 128) throw new Error('bad number');
    return content.reduce((value, byte) => (value << 8n) | BigInt(byte), 0n);
  });
}
function checkAlgorithm(node: Node | undefined) {
  const inside = expect(node, SEQUENCE);
  const wanted = RSA_ALGORITHM.subarray(2, 13);
  if (!wanted.every((byte, i) => inside[i] === byte))
    throw new Error('This is not an RSA key. Only RSA keys work here.');
}

export const looksLikePem = (text: string) => text.includes('-----BEGIN ');

export function parsePem(text: string): PemKey {
  if (text.length > MAX_PEM_CHARS) throw new Error('This key file is too large.');
  const block = /-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/.exec(text);
  if (!block) throw new Error('This key is incomplete. Copy the BEGIN and END lines too.');
  const [, label, body] = block;
  if (label === 'ENCRYPTED PRIVATE KEY' || body.includes('ENCRYPTED'))
    throw new Error(
      'Password-protected keys are not supported. Save a copy without a password and use that one.',
    );
  if (label === 'CERTIFICATE')
    throw new Error('This is a certificate, not a key. Paste the RSA public key itself.');
  if (!['PUBLIC KEY', 'RSA PUBLIC KEY', 'PRIVATE KEY', 'RSA PRIVATE KEY'].includes(label))
    throw new Error(
      label === 'OPENSSH PRIVATE KEY'
        ? 'This is a key in the SSH format, which the lab cannot read. Convert a copy first: ssh-keygen -p -m PKCS8 -f yourkey'
        : `The lab cannot read a “${label}” block. Paste an RSA public or private key.`,
    );
  try {
    let der = fromBase64(body.replace(/\s+/g, ''), MAX_PEM_CHARS);
    if (label === 'PUBLIC KEY') {
      const [algorithm, bits] = read(expect(read(der)[0], SEQUENCE));
      checkAlgorithm(algorithm);
      der = expect(bits, BIT_STRING).subarray(1);
    }
    if (label === 'PRIVATE KEY') {
      const [, algorithm, inner] = read(expect(read(der)[0], SEQUENCE));
      checkAlgorithm(algorithm);
      der = expect(inner, OCTET_STRING);
    }
    if (label.endsWith('PUBLIC KEY')) {
      const [n, e, extra] = numbers(der);
      if (e === undefined || extra !== undefined) throw new Error('unexpected structure');
      return { kind: 'public', n, e };
    }
    const [version, n, e, d, p, q] = numbers(der);
    if (version !== 0n || q === undefined) throw new Error('unexpected structure');
    return { kind: 'pair', n, e, d, p, q };
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : '';
    if (message.startsWith('This is not an RSA key')) throw cause;
    throw new Error('This key could not be read. Check that it was copied completely.', {
      cause,
    });
  }
}
