# Offline training from an append-only answer log

Status: accepted, 2026-12-28

A Player can train with no connection, on any of their devices, and every Answer they give offline must survive. Each Answer is written to the device's disk first, with an ID made on the device, and is shown as saved only then. The server keeps the same log and merges Answers by ID, so a resend is harmless. Neither side stores a Drill's next date as its own fact: both work it out by replaying the Drill's Answers through the scheduler, so two devices that trained offline both keep every Answer and nothing can conflict. Repertoire edits are logged the same way, and the later edit to a move wins.

Importing and analysing Games stay on the server; offline devices keep the Analysis they last received.

## Considered options

- Download a Session pack and upload results later: rejected because the server would have to resolve clashes between devices, and a stored next date can be overwritten by a stale copy.
- Online-only Sessions: rejected by Viktor; training on a plane is a requirement.

## Consequences

- The scheduler must give the same result on the device and on the server, so it runs from one shared TypeScript module.
- The health app lost logged sets because its UI said "Synced" before the data was on disk; the rule "saved only after it is on disk" exists because of that bug.
