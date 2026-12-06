# WinCON

A fast, serverless **P2P & LAN file transfer** web application powered by **Node.js**, **React**, **Hyperswarm DHT**, **Noise XX end-to-end encryption**, and per-chunk **BLAKE2b** integrity verification.

No accounts, no cloud storage, no 1 GB relay limits, no speed caps, and zero telemetry.

## Features

- **Encrypted P2P Transfers (Hyperswarm + Noise E2EE)**: Connect across the internet or LAN using a 64-character hex topic code or scannable QR code, authenticated with topic-bound proofs over Noise `handshakeHash`.
- **Per-Chunk BLAKE2b Verification & Pause/Resume**: Streams files in 64 KB chunks over multiplexed `Protomux` channels (`wincon/drive`) with per-chunk hash verification and pause/resume support.
- **Instant LAN Guest Share Links**: Every session creates a direct HTTP download page (`/share/<token>`) with QR code and HTTP `Range` support so phones and browsers on the same Wi-Fi can download without installing anything.
- **Zero-Copy Host Disk Browser & Folder Drag-and-Drop**: Drag files or entire folder trees, paste text/URL snippets, or browse files directly from the host disk without uploading a duplicate copy.
- **Device Pairing & Local LAN Discovery**: Pair trusted devices once for online status indicators, one-click invites, and optional auto-accept, plus automatic local subnet discovery via UDP beacons.
- **Custom Self-Hosted Relay Support**: Optionally configure a self-hosted HyperDHT relay (`relay:<64-hex-pubkey>@host`) for strict NAT environments, with built-in latency testing.

## Tech Stack

- **Backend**: Node.js (native TypeScript stripping), Express 5, `ws`, `busboy`, `hyperswarm`, `hypercore-crypto`, `protomux`, `compact-encoding`
- **Frontend**: React 19, Vite 7, Tailwind CSS v4, `lucide-react`, `qrcode`, `jsqr`
- **Testing**: Vitest (`hyperdht/testnet.js` end-to-end P2P + HTTP tests)

## Quick Start

Requires **Node.js 23.6+** (tested on Node 26).

```bash
git clone https://github.com/<your-username>/WinCON.git
cd WinCON
npm install
npm run build
npm start
```

Open `http://localhost:4321` in your browser (or launch directly with `node --experimental-strip-types server/index.ts --open`).

### CLI Flags

| Flag | Description |
| --- | --- |
| `--port <number>` | Port to listen on (default: `4321`) |
| `--data-dir <path>` | Custom identity/settings storage directory (useful for running a 2nd local peer) |
| `--open` | Automatically open the UI in the default browser |
| `--lan-control` | Allow dashboard control from non-loopback LAN devices (by default LAN access is limited to `/share/:token` guest downloads) |

## Development & Tests

```bash
# Start backend server
npm run dev

# Start Vite HMR dev server (in a second terminal)
npm run dev:ui

# Typecheck & production build
npm run build

# Run unit & local P2P integration tests
npm test
```

## License

[MIT](LICENSE)
