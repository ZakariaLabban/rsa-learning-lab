# RSAcademy

**Live site: [rsalearninglab.xyz](https://rsalearninglab.xyz)**

A browser lab for learning RSA, built for EECE 455/632, Project 12. It follows the course from
the underlying maths to attacks on weak settings and real encrypted messages. No account or
server is needed: the cryptography runs in your browser.

![The RSAcademy home page](docs/images/home.png)

## What is inside

| Section | Contents |
| --- | --- |
| Start here | The big picture |
| The tools | GCD, inverse mod m (Extended Euclid), powers mod n (square and multiply) |
| RSA | RSA by hand, why it works, digital signatures |
| Going further | Miller-Rabin primality test, Chinese Remainder Theorem |
| Break it | Factoring a small key, small public exponent, guessing a predictable message |
| Use it for real | Keys and contacts, messages and files |
| Practice | Questions with hints and full solutions |

- **Keys:** 1024-bit and 2048-bit generation, small practice keys, fingerprints, PEM import and
  export.
- **Messages:** textbook RSA, RSA-OAEP or hybrid (RSA-OAEP with AES-256-GCM), with optional
  RSA-PSS signatures, or signing alone. Text up to 100,000 bytes and files up to 25 MiB.
- **Standard formats:** results open in other tools. See [standard formats](docs/standard-formats.md).
- **Optional accounts:** sync public keys, contacts and progress, share public-key links, and
  save a password-encrypted copy of a private key.
- **Offline:** after one visit the site reopens without a connection.

## Built with

React, TypeScript and Vite, with Web Workers for the heavy calculations. The RSA arithmetic,
key generation, OAEP and PSS are our own code; the browser's Web Crypto provides randomness,
SHA-256 and AES-GCM. Supabase handles optional accounts and Vercel hosts the site. An independent
Python implementation is used as a reference in tests.

## Run locally

Use Node 22.13 or newer.

```powershell
cd frontend
npm.cmd ci
npm.cmd run dev
```

For a production build, run `npm.cmd run build`, then `npm.cmd run preview`.

## Tests

From `frontend`:

```powershell
npm.cmd run lint
npm.cmd run format:check
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npx.cmd playwright install chromium
npm.cmd run test:browser
```

Python 3.11 or newer is needed only for the reference tests. From the repository root:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.lock.txt
.\.venv\Scripts\python.exe -m pytest -q
.\.venv\Scripts\python.exe -m reference.generate_vectors --check
.\.venv\Scripts\python.exe -m reference.generate_encoding_vectors --check
.\.venv\Scripts\python.exe -m reference.check_ts_outputs
```

CI runs these checks on every pull request, along with the database access-control tests.

Two earlier interfaces are kept in the source for regression tests and are not part of the
public site:

```powershell
cd frontend
npm.cmd run build -- --mode backup-test --outDir dist-backups
npm.cmd run test:browser -- --config playwright.backups.config.ts
```

## Repository layout

| Folder | Contents |
| --- | --- |
| `frontend/src/engine/` | RSA maths, key generation, OAEP, PSS, hybrid and standard formats |
| `frontend/src/features/` | Lessons, attacks, keys, messages and practice |
| `frontend/src/keyring/`, `auth/` | Stored keys and optional accounts |
| `frontend/browser-tests/` | Browser tests |
| `reference/`, `tests/` | Python reference implementation and its tests |
| `supabase/` | Database migrations and access-control tests |
| `docs/` | Technical notes; older material is in `docs/archive/` |

## Security limitations

This is an educational application. The code is not audited and its BigInt arithmetic is not
constant-time, so do not use it to protect real secrets.

- Textbook RSA is deterministic and has no integrity check. It is included to show why.
- 1024-bit keys are kept for the assignment; 2048-bit is the default.
- Private keys are forgotten on reload unless you choose to keep them in the browser, where they
  are saved unencrypted.
- A password-encrypted copy of a private key cannot be recovered if the password is forgotten.
- See [Where RSAcademy stores keys](docs/key-storage.md) for storage and recovery options.

## Documentation

- [Architecture](docs/architecture.md) and [engine contracts](docs/engine-contracts.md)
- [Lecture view](docs/lecture-view.md), [offline use](docs/offline.md) and [hardening](docs/hardening.md)
- [Standard formats](docs/standard-formats.md) and the older [envelope v2](docs/envelope-v2.md)
- [Vercel deployment](docs/vercel-deployment.md) and [Supabase setup](supabase/README.md)
- [Verify a shared RSA public key](docs/verify-public-key.md)
- [Contributing](CONTRIBUTING.md)
