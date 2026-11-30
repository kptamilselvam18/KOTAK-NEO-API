# Kotak Neo ATP-LTP Option Chain Scanner

A React/Vite dashboard with an Express backend for authenticated Kotak Neo market-data access, option-chain filtering, live quotes, and ATP/LTP-based signals.

## Current status

This project is a development prototype. It now includes scanner lifecycle fixes, explicit logout/session cleanup, tested signal generation, and GitHub Actions validation. Live trading use still requires verification against Kotak Neo's current API and WebSocket protocol.

## Requirements

- Node.js 20 or newer
- A Kotak Neo API access token
- A Kotak Neo account with the required login factors
- Network access to Kotak Neo API endpoints

The official Kotak Neo developer portal is [napi.kotaksecurities.com/devportal](https://napi.kotaksecurities.com/devportal/). Confirm the Login, MasterscripFiles, and Websocket API contracts there before live use.

## Local setup

```bash
npm install
npm run lint
npm test
npm run dev
```

Open `http://localhost:3000`.

The application asks for the access token, mobile number, password/UCC, TOTP, and MPIN at runtime. Do not commit these values or place them in source control.

## Available commands

- `npm run dev` starts the TypeScript Express/Vite server.
- `npm run lint` runs TypeScript validation.
- `npm test` runs the signal-generation tests.
- `npm run build` builds the frontend.
- `npm start` starts the server with `tsx`.
- `docker build -t kotak-neo-api .` builds a production container.
- `docker run --env-file .env -p 3000:3000 kotak-neo-api` runs it locally.

## Backend routes

- `GET /api/health` reports server and session health.
- `POST /api/login/step1` starts the Kotak Neo login flow.
- `POST /api/login/step2` validates the MPIN and establishes an in-memory session.
- `POST /api/logout` closes the WebSocket and clears the in-memory session.
- `GET /api/scrip-status` reports script-master readiness.
- `GET /api/expiries?symbol=NIFTY` returns available expiries.
- `POST /api/option-chain` filters the downloaded option chain.
- `/api/proxy/*` proxies authenticated Kotak Neo REST requests.
- `/ws` relays selected live quote subscriptions to the browser.

## Important limitations before deployment

1. The Kotak Neo binary WebSocket packet offsets must be validated against the current official protocol.
2. Sessions are currently in memory and intended for a single-user deployment.
3. Add a durable, per-user authentication/session layer before exposing this publicly.
4. Add rate limiting, audit logging, secret management, HTTPS, and a production reverse proxy.
5. Validate all signals with replayed and live market data before using them for decisions.
6. Confirm the current Kotak Neo terms, API limits, and exchange/data-use requirements.

## Manual validation checklist

After installing dependencies, the operator must:

1. Log in with a test account.
2. Confirm scrip-master download reaches Ready.
3. Confirm NIFTY/BANKNIFTY/FINNIFTY expiries refresh when the symbol changes.
4. Start and stop scanning several times.
5. Confirm live LTP, ATP, OI, and OI-change values against Kotak Neo.
6. Confirm WebSocket reconnect and logout behavior.
7. Run the application only after checking that signals match the intended strategy.

Never use production credentials in automated tests.
