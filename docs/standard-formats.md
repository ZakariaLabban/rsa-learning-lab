# Standard formats

The Messages page writes results that do not depend on this app.

| Method | Result | Opens with |
| --- | --- | --- |
| Hybrid | JWE compact (RFC 7516), `RSA-OAEP-256` and `A256GCM` | any JOSE library |
| Hybrid, signed | a `PS256` JWS (RFC 7515) inside the JWE, outer `cty` is `jose` | any JOSE library |
| Signed only | a `PS256` JWS, readable by anyone | any JOSE library |
| OAEP | base64 of the ciphertext, SHA-256 with MGF1-SHA256 and no label | OpenSSL |
| Textbook | base64 of the blocks, each as wide as n | OpenSSL with no padding, one block at a time |

With OAEP or textbook, a signed message is the same JWS text, cut into blocks and encrypted.

JWE headers carry `kid` (this app's key fingerprint, optional when reading), `cty` (the media
type) and, for files, a `filename` parameter that other libraries ignore.

The reader chooses the private key to decrypt with, then the public key to verify with; no key is
found automatically. Decrypting also accepts hexadecimal, line-wrapped base64, JWE made by other tools with the same
algorithms (including a signed JWS placed inside it), a `PS256` JWS on its own, and `rsa-lab.v2:` envelopes from earlier versions.

## Keys

Public keys: PEM `PUBLIC KEY` (SubjectPublicKeyInfo) or `RSA PUBLIC KEY`. Private keys: PEM
`PRIVATE KEY` (PKCS#8) or `RSA PRIVATE KEY`, without a password. Sizes are the same as
elsewhere in the app: 1024 or 2048 bits, or teaching keys up to 64 bits. The app's `.pub`
and key-pair JSON files still work and also carry a name.

## Limits

Text messages on the Messages page are limited to 100,000 bytes and files to 25 MiB. Other JOSE algorithms, compressed JWE and JSON
serialisation are not read. Textbook RSA carries no check, so it is only accepted when the
result is readable text.
