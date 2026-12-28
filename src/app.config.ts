/**
 * This app's names. Client-safe constants only: no secrets, nothing read from
 * the environment. `bun run rename <slug> "<Display Name>"` rewrites them.
 */
export const app = {
	slug: "chess-coach",
	displayName: "Chess Coach",
	/** Authentik groups (the Terraform app module creates them). */
	usersGroup: "Chess Coach Users",
	adminsGroup: "Chess Coach Admins",
	agentsGroup: "Chess Coach Agents",
	/** The Postgres NOTIFY channel for realtime events. */
	realtimeChannel: "chess_coach_events",
	/** The public address; chess.com's User-Agent names it. */
	publicUrl: "https://chess.viktorbarzin.me",
	/** A forwarding alias chess.com can write to about our requests. */
	contact: "chess-coach@viktorbarzin.me",
	/** How often lists refetch while realtime is off (a connection budget of 1, e.g. Cloud's nano). */
	pollMs: 10_000,
	/**
	 * Telemetry (app-stack ADR-0002, infra ADR-0041): pageviews, replay and
	 * product events go to Rybbit, errors to GlitchTip. On by default for new
	 * apps; set `enabled: false` here, or TELEMETRY=off in the environment,
	 * to opt out.
	 */
	telemetry: {
		enabled: true,
		/** The Rybbit site the first-party apps share. */
		siteId: "1",
		/** The browser sends only from this domain and its subdomains. */
		productionHosts: ["viktorbarzin.me"],
	},
	/** migrationLockKey("chess-coach") from @viktorbarzin/pg. */
	migrationLockKey: 1041356674696326086n,
} as const;
