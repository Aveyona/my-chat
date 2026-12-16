# webpush – doručovanie notifikácií My Chatu

Malá služba (Node 22, bez knižníc) na live serveri My Chatu. Web (WordPress) notifikáciu zašifruje a podpíše
kľúčmi VAPID – kľúče ostávajú na webe. Služba len doručí dávku všetkým zariadeniam naraz a pri dočasnej chybe
(429, 5xx, sieť) skúša znova (po 5 s, 30 s, 2 min). Keď služba nefunguje, web posiela notifikácie sám.

## Inštalácia (docker compose live servera)

```yaml
  webpush:
    image: node:22-alpine
    working_dir: /app
    command: ["node", "server.mjs"]
    environment: ["CENT_API=${CENT_API}"]
    volumes: ["./webpush:/app:ro"]
    mem_limit: 128m
    restart: unless-stopped
```

Caddy (doména live servera):

```
	@push path /push/*
	reverse_proxy @push webpush:8093
```

Prístup: hlavička `X-API-Key` = kľúč HTTP API Centrifugo (`CENT_API`), ten istý, ktorý má web v `wp-content/my-chat-live.php`.

- `POST /push/send` – `{ "items": [ { "id", "endpoint", "auth", "body" (base64), "ttl", "urgency" } ] }`
- `GET /push/health` – `ok <verzia>`
- `GET /push/stats` – počítadlá od štartu a za 24 h

Doručuje len na známe služby notifikácií (Google, Mozilla, Apple, Microsoft).
