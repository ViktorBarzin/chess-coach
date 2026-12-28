# Game data sources: chess.com and lichess

Researched 2026-12-28. Facts for the chess-coach design: how to fetch a player's games, what each game contains, the limits, and how to prove a player owns a username. Live probes used 6 sequential requests to api.chess.com with User-Agent `chess-coach-research/0.1`; no 403 or 429 was returned.

## Summary

| | chess.com Published-Data API | lichess API |
|---|---|---|
| Auth to read games | none | none (OAuth raises the stream rate) |
| Unit of fetch | one JSON document per player per month | one streamed ndjson or PGN response for any date range |
| Rate rule | serial requests unlimited; parallel requests may get 429 | one request at a time; on 429 wait 1 minute |
| Per-move clocks | yes, `[%clk]` in every PGN (measured 193/193) | yes, with `clocks=true` |
| Engine data | `accuracies` only, and only when someone ran Game Review (measured 32/193) | per-move evals and accuracy with `evals=true`, `accuracy=true`, only for analysed games |
| Ownership proof | OAuth/OIDC exists but needs an approved application | self-service OAuth PKCE, no registration |

## chess.com

### Rate limits and etiquette

Source: [Published-Data API](https://www.chess.com/news/view/published-data-api).

- "Your serial access rate is unlimited." Wait for each response before the next request and you should not be throttled.
- Parallel requests "may be blocked" depending on the work earlier requests took. "You should be prepared to accept a `429 Too Many Requests` response from our server for any non-serial request that you make." HTTP/2 multiplexing counts as parallel.
- Suspicious activity can get an app blocked. "If you supply a recognizable user-agent that contains contact information," they try to reach you before blocking. So production should send `chess-coach/<version> (+<url>; <contact email>)`.
- The API is read-only and public data only.

### Terms for a multi-user app

The API page has no commercial or per-app terms. It asks apps to respect chess.com IP (board colours, piece designs, sounds, move-classification glyphs) and to email legal@chess.com when unsure. The [OAuth blog post](https://www.chess.com/blog/CHESScom/chess-com-oauth-login-connected-board-application) calls the Public API open "for all to use". I found no written per-app quota. **Unverified:** whether chess.com has a policy on a server fetching archives on behalf of many users; asking via the [Developer Community club](https://www.chess.com/club/chess-com-developer-community) would settle it.

### Caching

Docs: "Each response has `ETag` and `Last-Modified` headers"; a matching `If-None-Match` or `If-Modified-Since` returns `304 Not Modified`. Docs also say endpoints refresh "at most once every 12 hours" and in another place "every 24 hours", which contradict each other.

Measured on 2026-12-28:

| Request | Status | cache-control | Notes |
|---|---|---|---|
| `/games/archives` | 200 | `public, max-age=60` | 44 monthly URLs, 2020/02 to 2026/12, gaps for months with no games |
| `/games/2026/12` (current month) | 200, 461 KB | `public, max-age=5` | 134 games, cf-cache MISS |
| `/games/2026/11` (closed month) | 200, 199 KB | `public, max-age=5` | 59 games |
| `/games/2026/11` + `If-None-Match` | 304, 0 bytes | `public, max-age=5` | served from Cloudflare edge (HIT, age 2) |
| same, 15 s later | 304, 0 bytes | | still edge HIT, age 19 |
| `/pub/player/viktorbarzin` | 200 | `public, max-age=5` | profile |

Observations:
- `ETag` is a weak ETag (`W/"..."`) and was stable across requests for the closed month. Conditional GET works.
- `Last-Modified` equals the time of the request (`Monday, 28-Dec-2026 15:42:34 GMT+0000`, non-RFC format), so it says nothing about when games changed. Use `ETag`, not `If-Modified-Since`.
- The 304s were answered by Cloudflare, so I did not prove the origin compares ETags. The current month max-age of 5 s means a new game shows up in seconds, not 12 to 24 hours. **Unverified:** that the current month's ETag changes after a new game.

### Endpoints

- `GET /pub/player/{user}/games/archives`: list of monthly archive URLs, ascending.
- `GET /pub/player/{user}/games/{YYYY}/{MM}`: games that ended in that month, ascending by end time; empty array for a month with no games.
- `GET /pub/player/{user}/games/{YYYY}/{MM}/pgn`: the same month as one PGN file.
- `GET /pub/player/{user}`: profile (`@id, avatar, country, followers, is_streamer, joined, last_online, league, name, player_id, status, streaming_platforms, url, username, verified`; `location` appears when set).

### Per-game JSON shape

Measured over 193 games (2026/11 and 2026/12). Every game had: `url, pgn, time_control, end_time, rated, tcn, uuid, initial_setup, fen, time_class, rules, white, black, eco`. `accuracies` was present in 32 of 193 games (17%); docs say it exists only "if previously calculated", meaning someone opened Game Review. `white`/`black` hold `rating` (after the game), `result`, `@id`, `username`, `uuid`.

Field notes:
- `eco` is an opening URL, not a code. The ECO code (`B33`) and `ECOUrl` are PGN headers.
- `fen` is the final position. `initial_setup` is the start FEN (matters for chess960).
- `tcn` is chess.com's compact move encoding, undocumented in the API page. The PGN carries the same moves.
- `time_class` values seen: blitz, rapid, bullet. `rules` seen: chess. Docs list daily and variants too.
- `result` values seen: win, resigned, checkmated, timeout, abandoned, repetition, insufficient.
- Every PGN carries a per-move clock comment `{[%clk 0:03:01.9]}` (193/193 for these live games). **Unverified:** clocks in daily games and games from 2020.
- No per-move evaluations or move classifications are exposed. Mistake detection needs our own engine.

Trimmed example (2026/11, PGN cut to 4 moves):

```json
{
  "url": "https://www.chess.com/game/live/186481473600",
  "pgn": "[Event \"Live Chess\"]\n[Site \"Chess.com\"]\n[Date \"2026.11.03\"]\n[White \"viktorbarzin\"]\n[Black \"p1xelkn1ght\"]\n[Result \"1-0\"]\n[ECO \"B33\"]\n[ECOUrl \"https://www.chess.com/openings/Sicilian-Defense-Open-3...cxd4-4.Nxd4\"]\n[WhiteElo \"1491\"]\n[BlackElo \"1447\"]\n[TimeControl \"180+2\"]\n[Termination \"viktorbarzin won on time\"]\n[Link \"https://www.chess.com/game/live/e77a3ce7-d7bb-11f1-9db9-d43d3b01000f\"]\n\n1. e4 {[%clk 0:03:01.9]} 1... c5 {[%clk 0:03:00.1]} 2. Nf3 {[%clk 0:03:02.1]} 2... Nc6 {[%clk 0:03:01.7]} 3. d4 {[%clk 0:03:02.8]} 3... cxd4 {[%clk 0:03:02.4]} 4. Nxd4 {[%clk 0:03:04.7]} ... 1-0",
  "time_control": "180+2",
  "end_time": 1793734206,
  "rated": true,
  "accuracies": { "white": 73.96, "black": 68.3 },
  "tcn": "mCYIgv5QlBIBvBQB...",
  "uuid": "e77a3ce7-d7bb-11f1-9db9-d43d3b01000f",
  "initial_setup": "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
  "fen": "2r2q1k/pp4R1/5p1p/5P2/2r5/2P3Q1/PP6/2K3R1 b - - 0 29",
  "time_class": "blitz",
  "rules": "chess",
  "white": { "rating": 1491, "result": "win", "@id": "https://api.chess.com/pub/player/viktorbarzin",
             "username": "viktorbarzin", "uuid": "9b7a222e-46ad-11ea-aa0b-d1329227471f" },
  "black": { "rating": 1447, "result": "timeout", "@id": "https://api.chess.com/pub/player/p1xelkn1ght",
             "username": "p1xelkn1ght", "uuid": "cf492af4-0c2b-11ee-8e74-d1033bf9ea62" },
  "eco": "https://www.chess.com/openings/Sicilian-Defense-Open-3...cxd4-4.Nxd4"
}
```

The full PGN also has `Round, CurrentPosition, Timezone, UTCDate, UTCTime, StartTime, EndDate, EndTime` headers. Raw responses: `/tmp/chess-research/` (scratch, not kept).

### Proving a user owns a chess.com username

1. **chess.com OAuth 2.0 / OIDC.** Exists, but access is by application through a [Google Form linked from the OAuth post](https://www.chess.com/blog/CHESScom/chess-com-oauth-login-connected-board-application) (Jan 2024). The post states no criteria, scopes or timeline. A [third-party implementation](https://github.com/andrewnakas/ChessGpt/pull/11) uses issuer `https://oauth.chess.com`, authorization code + PKCE, scope `openid profile`, and reads `preferred_username`. [Developers report](https://appwrite.io/threads/1438376324514189425) no self-service registration. **Unverified:** approval time and whether a hobby PWA qualifies.
2. **Profile challenge without OAuth.** The app shows a random code; the user pastes it into a public profile field; the server reads `/pub/player/{user}` and checks. `name` and `location` are in the public profile. **Unverified:** how fast an edit appears in the API (profile max-age measured at 5 s, docs say up to 12 to 24 h), and which field users can edit easily on mobile.
3. **No proof.** Reading games needs no ownership: any username's games are public. Proof only matters if the app gates data per user or lets one user claim an account.

## lichess

Sources: [lichess API docs](https://lichess.org/api) (blocked to the fetch tool with 403), read from the [OpenAPI spec](https://github.com/lichess-org/api/blob/master/doc/specs/lichess-api.yaml) and [games-by-user spec](https://github.com/lichess-org/api/blob/master/doc/specs/tags/games/api-games-user-username.yaml). No live calls.

- **Endpoint:** `GET https://lichess.org/api/games/user/{username}`. Streams all games, newest first by default (`sort=dateAsc` available). Response is PGN, or ndjson with `Accept: application/x-ndjson`.
- **Parameters:** `since`, `until` (ms timestamps), `max`, `vs`, `rated`, `perfType`, `color`, `analysed`, `moves` (default true), `pgnInJson`, `tags`, `clocks`, `evals`, `accuracy`, `opening`, `division`, `literate`, `lastFen`, `ongoing`, `finished`. `clocks`, `evals`, `accuracy`, `opening` default to false.
- **Clocks:** `clocks=true` gives `[%clk]` PGN comments or centiseconds in JSON.
- **Evals:** `evals=true` adds per-move evaluations only when the game has server analysis; `analysed=true` filters to those games.
- **Throughput:** the stream is throttled to 25 games/s anonymous, 30 games/s with OAuth, 60 games/s for your own games.
- **Rate limits:** "Only make one request at a time." On 429, "waiting one minute before retrying will be sufficient" in most cases.
- **OAuth:** authorization code with PKCE (`S256`), "unregistered and public clients (no client authentication, choose any unique client id)". Tokens live about a year; no refresh tokens. Reading `/api/account` with any token proves the username. I believe that call needs no scope; **unverified**.

## Backfill time

| Source | Requests for a backfill | Estimate for 600 to 2000 games |
|---|---|---|
| chess.com | 1 for the archive list + 1 per month with games (44 for viktorbarzin) | 45 serial requests. At 0.3 to 1 s each (guess, I did not time them), 15 to 45 s. Game count does not change the request count much; month count does. |
| lichess | 1 streamed request | 600 games / 25 per s = 24 s; 2000 games = 80 s (anonymous); 2000 own games with the user's token = 34 s |

The chess.com months observed here held 59 and 134 games, so viktorbarzin likely has well above 600 games in total. **Unverified:** total count; summing all 44 months was outside the 6-request budget.

Many users at once: chess.com allows unlimited serial requests per client but limits parallel ones, so a server should run one global serial queue (or a small pool, watching for 429) across all users. Lichess asks for one request at a time per client, so the same rule applies there.

## Incremental sync

chess.com:
1. Fetch `/games/archives` (cache 60 s). New month URLs mean new months.
2. Closed months (before the current UTC month) are effectively immutable. Store each month's `ETag` and skip it, or send `If-None-Match` for a cheap 304 when re-checking.
3. Re-fetch only the current month (and the previous one for a few hours after month change, since games are filed by end time) with `If-None-Match`. On 200, upsert games by `uuid`.
4. Do not rely on `Last-Modified`; it reflects request time.

lichess: store the newest game's end time and call the export with `since=<last+1>`; one request returns only new games.
