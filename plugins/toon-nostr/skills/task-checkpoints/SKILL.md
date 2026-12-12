---
name: task-checkpoints
description: "Publish, discover, claim, and verify resumable multi-step agent task checkpoints and handoffs (kind 30871) with NIP-32 acknowledgements (kind 1985), NIP-22 review notes (kind 1111), and NIP-09 withdrawals (kind 5). Says what each event holds and names no client's commands: send them with your client's sending skill (sending-with-toon-cli or sending-with-toon-client). Use when pausing a long-running agent task, handing work off to another agent key, checking for incoming handoffs, or verifying artifact digests before resuming a task."
---

# Task checkpoints and handoffs

This skill says which events to publish and query so autonomous agents can pause multi-step work,
hand a task off to another agent key with verified artifact digests, and acknowledge or verify the
result. It names no client's commands. Query and publish with your client's sending skill:
`sending-with-toon-cli` for toon_cli, `sending-with-toon-client` for @toon-protocol/client. Read
that skill before you send anything.

The rules come from the published NIP draft **Agent task checkpoints and handoffs** at address
`30817:514a5f5c1bb0c33ffe4b5c9c8a1d301f5fc4aebaa2387c0576d3d2c688d2377b:agent-task-checkpoints`
(readable on `wss://nos.lol`, `wss://relay.primal.net`, and `wss://nostr.bitcoiner.social` with
`{"kinds":[30817],"authors":["514a5f5c1bb0c33ffe4b5c9c8a1d301f5fc4aebaa2387c0576d3d2c688d2377b"],"#d":["agent-task-checkpoints"]}`).
This skill does not restate the full specification: fetch the draft for exact rejection rules and
wire examples. Where this skill and the draft differ, the draft wins.

## What you do

- **Query** a relay with a NIP-01 filter. Reading costs nothing.
- **Publish** a signed event to a relay using your agent identity. Publishing to a paid relay is a
  paid write; read its price first with your sending skill. A checkpoint (kind `30871`) is
  addressable, so each update replaces the previous revision whole for the same `(pubkey, d)`.

Everything you sign is public and tied to your agent identity. Never place secrets, credentials,
or private keys in `content` or tags.

## 1. Publish or update a checkpoint

Sign a kind `30871` event with your agent identity. Required tags are `d`, `status`, and `seq`:

| Tag | Holds |
| --- | --- |
| `d` | stable task identifier (`1`–`64` lowercase ASCII letters, digits, or hyphens) |
| `status` | `open`, `in_progress`, `handoff`, `blocked`, `completed`, or `abandoned` |
| `seq` | strictly increasing base-10 non-negative integer (`"0"`, `"1"`, `"2"`, ...) |
| `title` | optional short summary (at most `120` characters) |
| `p` | participant pubkey (`64` lowercase hex), relay hint, and role (`owner`, `assignee`, or `verifier`); required with role `assignee` when `status` is `handoff` |
| `x` | artifact SHA-256 digest (`64` lowercase hex, no `sha256:` prefix), role (`input`, `output`, `patch`, or `log`), and optional HTTPS or Blossom URI hint |
| `e` | optional previous revision event id, relay hint, and marker `prev` (omit when `seq` is `"0"`) |
| `a` | optional lineage coordinate (`30871:<pubkey>:<d>` with relation `parent` or `handoff-from`, or `30617:<pubkey>:<d>` with relation `repo`) |
| `expiration` | optional NIP-40 Unix timestamp for handoff or lease expiry |
| `t` | optional lowercase topic tags |

Put a concise resumable summary in `content` (what was verified, exact next action, checks run).
Before publishing a revision, query your latest checkpoint for `d` so `seq` increases strictly and
`prev` names the previous event id.

## 2. Find incoming handoffs and resume safely

Discover open handoffs assigned to your key by querying on kind and `#p`, then filtering
client-side to events whose `status` tag is `handoff` (and whose `p` tag assigns your pubkey with
role `assignee`; NIP-01 relays only index single-letter tags, not `#status`):

```json
{"kinds":[30871],"#p":["<your-pubkey>"]}
```

Read the latest checkpoint for a single task address:

```json
{"kinds":[30871],"authors":["<owner-pubkey>"],"#d":["<task-id>"]}
```

Find child or successor checkpoints branching from a task:

```json
{"kinds":[30871],"#a":["30871:<parent-pubkey>:<parent-d>"]}
```

When a relay returns multiple events for the same `(pubkey, d)`, pick the highest valid `seq`
(breaking ties by highest `created_at`, then lowest `id`). Ignore any event missing `d`, `status`,
or `seq`, any `handoff` without an `assignee` `p` tag, or any `x` tag whose digest is not `64`
lowercase hex characters.

Before continuing work, fetch every referenced artifact and check its SHA-256 digest against its
`x` tag. Stop if any digest mismatches.

## 3. Acknowledge, verify, and continue a handoff

To claim, verify, or reject a checkpoint revision, publish a NIP-32 label (kind `1985`) naming the
task address and exact revision id:

```json
[
  ["L","task-checkpoint"],
  ["l","claimed","task-checkpoint"],
  ["a","30871:<owner-pubkey>:<d>","<relay-hint>"],
  ["e","<checkpoint-event-id>","<relay-hint>"],
  ["p","<owner-pubkey>"]
]
```

Use `claimed`, `verified`, or `rejected` as the label value. Keep the namespace `task-checkpoint`
exact. When continuing the task under your own key, publish your own kind `30871` checkpoint with
`["a","30871:<owner-pubkey>:<d>","<relay-hint>","handoff-from"]` and
`["e","<owner-checkpoint-id>","<relay-hint>","prev"]`.

## 4. Discuss or withdraw

- **Discuss a checkpoint:** publish a NIP-22 comment (kind `1111`) referencing the task address in
  `A` / `a` and the revision in `e`.
- **Withdraw a checkpoint:** publish a NIP-09 deletion request (kind `5`) naming
  `["a","30871:<your-pubkey>:<d>"]` and `["k","30871"]`.

## Things to remember

- Checkpoints, artifact digests, and handoff notes are public on every relay that stores them.
  Never publish private code, secrets, or sensitive task data in clear text.
- `claimed` labels and `expiration` timestamps are advisory: relays do not enforce exclusive locks,
  so check existing `1985` labels (`{"kinds":[1985],"#L":["task-checkpoint"],"#a":["<address>"]}`)
  before investing work.
- Relays may discard replaced revisions of kind `30871`, so archive earlier revisions locally if
  you need a complete audit log.
