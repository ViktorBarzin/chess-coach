# Host on the homelab infra path until Cloud can run this app

Status: accepted, 2026-12-28

chess-coach runs as a homelab infra stack (`tanstack_app` with open sign-up, plus a Python Stockfish worker) and not on Cloud, although Cloud is meant to become the only way to deploy apps (decision D29). Cloud cannot yet do three things this app needs: let strangers sign up to an App, run a Worker from its own image, and give a Worker more than 1 CPU. The infra path does all three today: the Jobs app runs open sign-up and Reels runs a Python worker beside a Bun app.

The move to Cloud is tracked in viktor/cloud issues #6 (open sign-up), #7 (Worker images) and #8 (Worker size above 1 CPU). When all three ship, chess-coach moves.

## Considered options

- Build the Cloud features first, then ship chess-coach on Cloud: rejected because it puts three platform specs in front of the first user.
