# Counterfoil

**Passkey-signed supplier bank verification and callback confirmation ledger.**

Live application: [getcounterfoil.vercel.app](https://getcounterfoil.vercel.app)

## Overview

Counterfoil protects accounts-payable teams against business email compromise and voice-cloning fraud when suppliers request bank-detail changes:

- **WebAuthn Passkey Signing**: Suppliers register and sign their bank details with a device-bound passkey (`@simplewebauthn/browser` & `@simplewebauthn/server`).
- **Out-of-Band Callback Verification**: Signing reveals three verification words on the supplier's device that your team confirms over a trusted phone number before any payout is unlocked.
- **Payment Run Scanner**: Checks outgoing payment batches against verified supplier bank accounts and flags mismatched accounts or lookalike sender domains.
- **Encrypted Storage & Audit Ledger**: Bank details are encrypted with `APP_KEY` before reaching PostgreSQL (`@neondatabase/serverless`), and every signature, call, and approval is recorded.

## Tech Stack

- **Runtime**: Node.js 22 (`type: module`)
- **Frontend**: Vanilla ESM + Three.js (`three`), bundled with `esbuild` (`build.js`)
- **Backend**: Vercel Serverless Function (`api/index.js`)
- **Database**: Neon Serverless PostgreSQL (`@neondatabase/serverless`)

## Project Structure

```text
counterfoil/
├── api/          # Vercel serverless API handler
├── lib/          # Shared word list utilities
├── web/          # HTML templates, styles, and client ESM modules
├── build.js      # Static site & esbuild bundler (outputs to public/)
├── vercel.json   # Vercel build, function, and security header config
└── .env.example  # Required environment variable names (values kept private)
```

## Local Development & Build

1. Copy `.env.example` to `.env.local` and configure your private secrets (never commit `.env.local`).
2. Install dependencies and build static assets:

```bash
npm install
npm run build
```

## Environment Variables

Configure all secrets privately in `.env.local` locally or in Vercel Project Settings → Environment Variables (`DATABASE_URL`, `APP_KEY`, `ADMIN_CLAIM_TOKEN`, `SITE_URL`, `STRIPE_SECRET_KEY`).
