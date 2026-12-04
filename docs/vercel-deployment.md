# Vercel deployment

Project: `rsa-learning-lab`, framework Vite, root directory `frontend`,
Node 22, install `npm ci`, build `npm run build`, output `dist`.
`frontend/vercel.json` defines SPA fallback, asset caching and security headers.
The deployment needs no environment variables for guest cryptographic features.

Key generation, encryption/decryption, private reveal and the lessons
run locally in browser workers. No Python API is required for deployment. Python
is retained only for independent reference checks. The old server and launcher
were retired in #45; see [architecture](architecture.md).

Use preview deployments for PR acceptance, including real workers, direct/deep
links, reload, both themes, mobile sizes, cancellation, wrong-key errors and
1024/2048-bit message recovery. Verify the production domain without Vercel
authentication; previews may retain Vercel authentication protection. Hosted
checks must include CSP response headers, not just local Vite preview.

Production is served at https://rsalearninglab.xyz.
The offline service worker is served as `/sw.js` with the catch-all `no-cache`
header; see [offline.md](offline.md).
GitHub main requires a pull request and passing CI before merge. Keep this protection
enabled. Preview deployments are built from feature branches.

Guest features require only the static deployment. See the [Supabase setup guide](../supabase/README.md) for optional authentication, approved callback URLs, CSP and the privacy request mailbox.
