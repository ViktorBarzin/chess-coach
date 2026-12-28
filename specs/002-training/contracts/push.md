# Contract: reminder push

- Subscribe: server function `subscribeReminders({endpoint, keys: {p256dh, auth}})`, needs a connection; writes `push_subscription`.
- Unsubscribe: `unsubscribeReminders({endpoint})`; also deletes on a 404 or 410 from the push service.
- Payload, JSON: `{"title": "chess-coach", "body": "<n> Drills due", "url": "/session"}`. No other Player data (`reminder.daily`).
- The service worker (004) shows it with `showNotification` and opens `url` on click.
- Sent at most once per Player per local day: the `reminders` job inserts a `reminder_sent (player_id, day)` row with on-conflict-do-nothing before sending and sends only when the row is new. A minute the job missed is caught up while the reminder time is less than 5 minutes past.
- The Player turns reminders on and off in the reminders panel of `/settings`.
