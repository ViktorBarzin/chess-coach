# Contract: Game notification payload

Sent by the jobs pod with `webPushSender`, TTL 3600 s, the same JSON shape the service worker reads for reminders plus `kind`:

```json
{ "kind": "games", "title": "chess-coach", "body": "2 Games analysed: 3 Mistakes", "url": "/games/<gameId>" }
```

- `url` is `/games/<gameId>` for one Game, `/` for several.
- One Game reads "1 Game analysed: 1 Mistake"; no Mistakes reads "2 Games analysed: no Mistakes".
- The service worker shows a payload with `kind: "games"` only when no window client is visible. A payload without `kind` (reminders) is shown as today.
