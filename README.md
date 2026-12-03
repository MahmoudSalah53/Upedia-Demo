# Upedia Academy — LiveKit Voice Assistant Frontend

Reverse-proxy demo and LiveKit voice assistant embed frontend for **[Upedia Academy](https://upediaacademy.com/)**, built with Next.js 15 and the EraCoda red morphing voice popup widget.

## Features

- **Direct Reverse Proxy (`https://upediaacademy.com/`)**: Serves English (`/`, `/courses/`, `/product/...`, `/try-demo/`, etc.) and Arabic (`/ar/...`) pages inside a persistent Host Shell iframe with full WordPress/WooCommerce/Elementor asset, font, REST (`/wp-json`, `/ar/wp-json`), and AJAX (`admin-ajax.php`, `?wc-ajax=...`) proxying.
- **EraCoda Red Morphing Voice Popup (`/embed-popup`)**: Same talking-face morphing voice widget design (`components/embed-popup/trigger.tsx`) powered by LiveKit (`livekit-client`, `@livekit/components-react`).
- **EraCoda Staging Access Gate & Disclaimer Bar**: Password-protected access gate (`middleware.ts`, `lib/access-gate-html.ts`), per-tab verification, bilingual EraCoda top disclaimer bar, and Demo Checkout Modal blocking real payments.
- **LiveKit RPC Ready**: Outgoing `dom_elements` / `close_session` and incoming `navigate`, `close_panel`, `show_products` / `show_courses`, WooCommerce Store API cart RPCs (`get_cart`, `add_to_cart`, `update_cart_quantity`, `remove_from_cart`), `checkout`, and generic DOM automation RPCs.

## Setup

1. Copy `.env.example` to `.env.local` and configure your LiveKit credentials and access password:

```bash
LIVEKIT_API_KEY=<your_api_key>
LIVEKIT_API_SECRET=<your_api_secret>
LIVEKIT_URL=wss://<project-subdomain>.livekit.cloud
ACCESS_PASSWORD=<your_access_password>
```

2. Install dependencies, build the embed bundles, and run:

```bash
pnpm install
pnpm build
pnpm start
```

For development:

```bash
pnpm build-embed-popup-script
pnpm dev
```

## Useful Routes

- `/` — Upedia Academy English live proxy + Voice Assistant
- `/ar/` — Upedia Academy Arabic live proxy + Voice Assistant
- `/embed-popup` — Standalone LiveKit Voice Widget popup view
- `/rpctester` — LiveKit RPC Tester UI
- `/dev` — Embed starter workbench
