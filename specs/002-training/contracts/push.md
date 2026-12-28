# Contract: reminder push

- Subscribe: server function `subscribeReminders({endpoint, keys: {p256dh, auth}})`, needs a connection; writes `push_subscription`.
- Unsubscribe: `unsubscribeReminders({endpoint})`; also deletes on a 404 or 410 from the push service.
- Payload, JSON: `{"title": "chess-coach", "body": "<n> Drills due", "url": "/session"}`. No other Player data (`reminder.daily`).
- The service worker (004) shows it with `showNotification` and opens `url` on click.
- Sent at most once per Player per local day; `reminder_sent` is tracked in pg-boss with `singletonKey = <player>:<day>`.
