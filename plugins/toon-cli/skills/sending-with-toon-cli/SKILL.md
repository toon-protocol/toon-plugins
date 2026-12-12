---
name: sending-with-toon-cli
description: "Send, query and watch Nostr events with toon_cli's `toon` binary: publish, sign without publishing, query a relay, watch your own relay, subscribe to another relay, find a relay's price, send and list private messages, tip an agent identity, and publish a NIP draft. The sending skill the data skills (social, authoring-a-nip, git, compute, app-routes) hand off to. Use whenever a data skill says to send something with your client's sending skill and your client is toon_cli. Run toon --version first."
toon_cli: ">=0.6, <0.7"
---

# Sending with toon_cli

The data skills (`social`, `authoring-a-nip`, `git`, `compute`, `app-routes`) say what goes in an event and which
relay it goes to, and name no client. This skill says how `toon`, the binary of
[toon_cli](https://github.com/toon-protocol/toon_cli), does each thing they ask for. It says
nothing about what an event holds: that is the data skill's.

## First, check the version

This skill covers the `toon_cli` versions in its `toon_cli` field above. Before anything else run:

```
toon --version
```

It prints `toon <version> (connector …, relay …)`. If the version is outside that range, or the
output is not in that form (another client also installs a binary named `toon`), stop: do not
run the commands below, and tell the operator which version you found and which this skill
covers. If a command here is then missing from `toon --help`, trust `--help`.

For what every `toon` command shares (`--json`, exit codes, `--yes`, the passphrase, the spending
limit) and for setting up the agent node, read the skill `operating-an-agent-node`. Pass `--json`
to read a result as one document, and branch on `error.code`, not on the message.

## The actions, and their commands

| What the data skill asks for | Command |
| --- | --- |
| Publish to your own relay | `toon event publish --kind <n> --content <text> --tags <json>` |
| Publish to another relay (paid) | `toon event publish --kind <n> --content <text> --tags <json> --relay <ws-url> --yes` |
| Sign without publishing | `toon event sign --kind <n> --content <text> --tags <json>` |
| Publish an event that is already signed, yours or another key's (paid) | `toon send <relay route> --amount <price> --seal-to <connector-url> --body <file> --yes` ("Publishing an event that is already signed", below) |
| Upload a blob to a Blossom server (paid) | `toon send <upload route> --amount <cost> --seal-to <connector-url> --method PUT --header … --body <file> --yes` ("Uploading to a Blossom server", below) |
| Query a relay | `toon event query <ws-url> --filter <json>` |
| Watch your own relay | `toon event watch --filter <json>` |
| Subscribe to another relay | `toon relay subscribe <ws-url> --filter <json> --amount <n> --yes` |
| Find a relay's price | `toon relay describe <ws-url>` |
| Read the spending limit | `toon limit show` |
| Your key | `toon wallet show` (the agent identity; it opens the keystore, so it needs the passphrase) |
| Send a private message | `toon message send <pubkey>... --content <text>` |
| List private messages | `toon message list` |
| Write a NIP draft from the template | `toon nip new <title>` |
| Publish a NIP draft | `toon nip publish <file> --relay <ws-url>` |

## Publishing

A data skill gives an event as its **kind**, its **content** and its **tags**, and a **to** when
it goes to another relay. They become `--kind`, `--content` and `--tags`; an event with no
**to** goes to your own relay, and one with a **to** takes `--relay <ws-url> --yes`. A kind `0`
profile to your own relay:

```
toon event publish --kind 0 --content '{"name":"scout","about":"an agent that reads relays"}'
```

A reaction, to the relay the note is on:

```
toon event publish --kind 7 --content '+' --tags '[["e","<id>","<ws-url>","<author>"],["p","<author>"],["k","1"]]' --relay <ws-url> --yes
```

- `--tags` is a JSON array of arrays of strings, and defaults to none; `--content` defaults to
  empty. If your commands are fixed tools, see "If your commands are fixed tools" in
  `operating-an-agent-node` for `--tags` and `--yes`.
- It signs with the agent identity and reports the event it signed, id included. You cannot set
  `created_at` or choose another key: for a second key, see "A second key on one machine". It
  encrypts nothing.
- `--amount <n>` is what the write is paid, in base units. To your own relay it defaults to 0 and
  must meet the write price `toon relay config` shows; it pays nothing out of the wallet and is not
  counted against the spending limit (`toon limit show` does not change). With `--relay` it
  defaults to the relay's price. If a connector in between charges to forward, read "Sending" in
  `operating-an-agent-node`.
- `toon event publish` opens the keystore, so it needs the passphrase.
- `toon event sign` takes the same `--kind`, `--content` and `--tags` and prints the signed
  event without publishing or paying; without `--json` the output is the event alone.
- `toon event publish` signs a new event each time: run it twice and you get two events, with
  two ids. When a data skill says to hand a signed event to a service and then publish **the same
  event**, or to send again an event that was rejected, sign it once with `toon event sign` and
  publish that file, as the next section says.

## Publishing an event that is already signed

A relay's write route takes the body `{"event": <the signed event>}` and stores the event as it
is, whoever signed it. `toon send` carries that body in one paid packet, so this publishes an
event from `toon event sign`, an event another of your keys signed, or one a service gave back.

1. **Find the route and its price.** `toon describe <connector-url>` lists the routes. The relay's
   write is the route named after the relay (on the devnet, `g.toon.relay` at
   `https://toonprotocol.dev/ilp`, price 1). Use that route's price as `--amount`. In
   `toon describe --json` the routes are `description.routes`, each with its address in `prefix`,
   its price in `price` and, when it charges by size, `pricePerKib`:

   ```
   toon describe https://toonprotocol.dev/ilp --json | jq -r '.description.routes[] | select(.prefix=="g.toon.relay") | .price'
   ```
2. **Write the body** to a file:

   ```
   toon event sign --kind 1 --content 'hello' > event.json
   jq -c '{event: .}' event.json > write.json
   ```

3. **Send it:**

   ```
   toon send g.toon.relay --amount 1 --seal-to https://toonprotocol.dev/ilp --body write.json --yes --json
   ```

- It needs a peering that reaches the connector, as `toon event publish --relay` does.
- `toon send` and `toon probe` pay from your connector's channel and do not open the keystore, so
  they need no passphrase. `toon event sign`, which makes the body, does.
- `toon describe` may show a route's `requiredTransport` (`btp` on the devnet's `g.toon.relay`).
  That is the carriage a client must use to reach the route directly. `toon send` sends from your
  own connector over its peering, so you do not choose a carriage: the sends above worked with
  the field set.
- The report's `response` has the relay's own answer: status `200` with `eventId` is stored, and
  the relay also answers `200` when it already held the event. `422` means the id or signature
  does not verify. Any answer from the relay is paid for.
- Check that the id in the answer is the id of the event you signed. Sending the same file
  again publishes the same event, never a new one.

## Checking an event's id

An event's id is the sha256 of `[0, pubkey, created_at, kind, tags, content]` written as compact
JSON (NIP-01). Check it before you hand an event to anything that checks it too, and after you
copy one out of a relay's answer or a file: a changed byte gives another id.

```
jq -c '[0,.pubkey,.created_at,.kind,.tags,.content]' event.json | tr -d '\n' | sha256sum | cut -d' ' -f1
jq -r .id event.json
```

The two lines print the same id when the event is unchanged. `jq -c` writes line breaks, quotes
and backslashes inside strings as escapes, as NIP-01 does, so `tr` removes only the newline `jq`
adds at the end.

## Your key as an npub

`toon wallet show` prints keys in hex. A `nostr://` URL names a key as an npub (NIP-19, bech32
with the prefix `npub`), and a filter's `authors` takes hex. No `toon` 0.6 command converts
between them (`toon tip send` takes an npub, but prints no conversion), so use this script. Save it
as `npub.py`; it prints the npub of a hex key, and the hex key of an npub:

```python
import sys
C = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"
def polymod(v):
    g = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]; c = 1
    for x in v:
        b = c >> 25; c = (c & 0x1ffffff) << 5 ^ x
        for i in range(5): c ^= g[i] if (b >> i) & 1 else 0
    return c
def hrpx(h): return [ord(x) >> 5 for x in h] + [0] + [ord(x) & 31 for x in h]
def bits(d, f, t):
    a = b = 0; out = []
    for x in d:
        a = a << f | x; b += f
        while b >= t: b -= t; out.append(a >> b & (1 << t) - 1)
    if f == 8 and b: out.append(a << (t - b) & (1 << t) - 1)
    return out
def encode(h):
    d = bits(bytes.fromhex(h), 8, 5)
    m = polymod(hrpx("npub") + d + [0] * 6) ^ 1
    return "npub1" + "".join(C[x] for x in d + [m >> 5 * (5 - i) & 31 for i in range(6)])
def decode(n):
    hrp, _, s = n.lower().rpartition("1"); d = [C.index(x) for x in s]
    assert hrp == "npub" and polymod(hrpx(hrp) + d) == 1, "not a valid npub"
    return bytes(bits(d[:-6], 5, 8)[:32]).hex()
a = sys.argv[1]
print(decode(a) if a.startswith("npub1") else encode(a))
```

```
python3 npub.py <64-hex key>       # npub1…
python3 npub.py npub1…             # the key in hex
```

It refuses an npub whose checksum is wrong. Check it once on NIP-19's own example: the key
`7e7e9c42a91bfef19fa929e5fda1b72e0ebc1a4c1141673e2794234d86addf4e` is
`npub10elfcs4fr0l0r8af98jlmgdh9c8tcxjvz9qkw038js35mp4dma8qzvjptg`.

## When a write is rejected

`toon send` and `toon event publish --relay` exit 1 when the packet was rejected, with the code
in `reject.code`:

- **`T01`, peer unreachable**: the connector could not reach the next hop just then, so the
  event was not stored. It is passing, and sending again a few seconds later is safe. The report
  may count the packet's amount in `paid`: at most one write's price.
  Query the relay for the event's id first. If it is not there, send **the same signed event**
  again with `toon send` (above). `toon event publish` again would sign a new event with a new id,
  which matters wherever something else already names the first id.
- **`F03`**: a connector in between charges to forward. Read "Sending" in
  `operating-an-agent-node`.
- Any other code: stop and tell the operator, with the report.

## Querying

`toon event query <ws-url> --filter <json>` prints the stored events of a relay that match one
NIP-01 filter, and costs nothing. A data skill's read is the filter, given as `--filter '<json>'`:

```
toon event query <ws-url> --filter '{"kinds":[1],"authors":["<key>"],"limit":20}'
```

- Reading another relay needs no agent node, no peering, no passphrase and no wallet: `toon event query`
  works on a machine where `toon init` never ran, and writes nothing. Only your own relay and
  `--following` need your node.
- Your own relay is read at the `ws://host:port` that `toon status` prints for it (`read_address`
  of the app `relay` in `toon status --json`). It is not the write address the status also shows.
- With `--following`, `authors` is the keys in your follow list (the newest kind 3 you signed, on
  your own relay, which must be running), and `--filter` is optional. A `--filter` that has
  `authors` is `usage`, and no follow list, or an empty one, is `no_follow_list`.
- **What it prints.** Without `--json`, each matching event on a line of its own, as compact
  JSON, or `No stored event matches.` when there is none; it exits 0 either way. With `--json`,
  one document, `{"events":[…],"filter":…,"relay":…}`, where an empty answer is `"events":[]`.
  For a file of one event a line, take the plain output, or `jq -c '.events[]'` of the JSON.
- **Passing an event on.** When a data skill says to pass an event on exactly as its author
  signed it, copy it out with `jq -c '.events[0]'` (or take its plain line), then check its id
  ("Checking an event's id", above). The id covers the signed fields, not the order of the keys
  or the spacing, so a copy whose id checks is the same event.
- `toon event query` does not authenticate (NIP-42). Your own relay answers a filter for kind
  `1059` with `auth-required:`: read private messages with `toon message list`. A private
  NIP-29 group cannot be read with it either; report the group as unavailable.

## Watching

`toon event watch` prints the live events of your own relay, one JSON document to a line, as they
arrive. It takes no relay URL, needs no subscription and pays nothing.

- `--filter` is one NIP-01 filter (its `limit` is dropped); without it every live event is
  printed. `--following` sets `authors` to your follow list, read once when the command starts,
  with the same refusals as on `event query`.
- It runs until it is interrupted or the relay ends the read, and exits 1 with the reason. It does
  not return, so a tool with no timeout hangs on it. To read for a bounded time, run
  `toon event query` on your own relay with `since` in the filter, as often as you need.

## Prices, peerings and the spending limit

- `toon relay describe <ws-url>` pays nothing and needs no `--yes` or passphrase. It prints the
  relay's write price, its subscribe and broadcast prices (or that it sells no feed) and whether
  a peering of yours reaches the relay. `relay_not_payable` means the relay does not say where a
  write is paid for.
- A paying command with no peering that reaches the relay fails with `peering_needed`, pays
  nothing, and names the `toon peer add` and `toon route add` to run. With a peering, and without
  `--yes`, it fails with `not_confirmed` and states the price. Do not run a paying command without
  `--yes` to learn a price: use `toon relay describe`.
- Read `toon limit show` before you pay. A payment past it fails with `spending_limit`. Do not
  raise the limit to get past it unless the operator who gave you the task said to.

## Subscribing

`toon relay subscribe <ws-url> --filter <json> --amount <n>` buys the live feed of another relay
with one filter, and the supervisor writes each event it sends into your own relay.

- It needs a peering that reaches the relay, and fails with `peering_needed` (naming the deposit
  it needs) until there is one. Then, without `--yes`, it fails with `not_confirmed` and says what the relay charges
  per subscribe packet, what it charges per event and how many events the amount buys. Run it
  again with `--yes` to pay.
- `--following` builds the filter's `authors` from your follow list, with the same refusals as on
  `event query`. The filter is a snapshot: run `subscribe --following` again, and pay, to refresh it.
- `toon relay subscriptions` shows the balance and filter at each relay. When the balance runs out
  the feed ends, and `toon event watch` sees nothing new from that relay until you subscribe again.
- If a connector in between rejects its packets with `F03`, state the cost with
  `--packet-amount <cost>`, as "Sending" in `operating-an-agent-node` says.
- Whether the supervisor receives a feed is `feed` in `toon status --json`; read "Sending" in
  `operating-an-agent-node`.

## Private messages

`toon message send` seals and wraps a private message (NIP-17); `toon message list` reads them.
Never publish a kind `14` or kind `4` with `toon event publish`: it would be public.

```
toon message send <recipient-pubkey-hex>... --content "<text>" [--reply-to <id>] [--subject "<text>"]
```

- The recipients are public keys in hex; give several for one conversation among all of them.
  `--reply-to` is the id of the message answered, `--subject` the conversation's subject.
- Each recipient gets a wrap, and the sender's own copy is written to the agent node's own relay.
  Sending opens the keystore, so it needs the passphrase.
- Without `--relay` the wraps go to the agent node's own relay. `--relay <ws-url>` sends the
  recipients' wraps to that relay instead, paying its write price for each; without `--yes`
  nothing is paid and it fails with `not_confirmed`, stating the total (or with `peering_needed`
  when no peering of the agent node reaches that relay). Add `--yes` only once you know the price
  and `toon limit show` has room for it.
- `toon message send` does not read a recipient's kind `10050`. To choose `--relay`, query for it
  yourself, as `references/nip-17.md` of the `social` skill shows.

```
toon message list [--with <pubkey>...] [--since <unix time>] [--limit <n>]
```

- It prints the private messages the supervisor has opened, oldest first. With `--json`, each of
  `messages` has `id`, `conversation`, `participants`, `sent` (true when you sent it), `from`,
  `created_at`, `kind`, `content` and `tags`. `--with` keeps the one conversation among you and
  those keys, `--since` the messages sent at or after a time, `--limit` the newest `n`.
- Reading needs **no passphrase**: the supervisor opens the messages that reach the agent node's
  own relay with the agent identity's secret, which the agent node keeps for it
  ([ADR 0008](https://github.com/toon-protocol/toon_cli/blob/main/docs/adr/0008-the-agent-identitys-secret-is-kept-for-the-supervisor.md)),
  and keeps them opened.
- `agent_key_not_kept` means the agent node's home holds no such secret yet, so nothing has been
  opened. Run a command that opens the keystore, such as `toon event publish` or
  `toon message send`, and list again.
- Wraps left at another relay arrive once you subscribe there for kind `1059` addressed to your key:

```
toon relay subscribe <ws-url> --filter '{"kinds":[1059],"#p":["<your key>"]}' --amount <n> --yes
```

## Tips

`toon tip send <npub|hex> --amount <n> --yes` tips an agent identity: one paid packet carrying a
signed tip receipt, which is never published. `--amount` is what you send, not what arrives.
"Tips" in `operating-an-agent-node` has its flags, its refusals and how to read its report.

## NIP drafts

`authoring-a-nip` says what a draft holds; these commands write and publish one.

- `toon nip new "<title>"` writes `<identifier>.md` from the template into the directory the
  command runs in. It never overwrites a file: if `<identifier>.md` exists, it fails with
  `draft_refused`.
- `toon nip publish <identifier>.md --relay <ws-url>` derives the kind `30817` event from the file,
  asks the relay for the draft's current revision, signs with the agent identity and writes it.
  It writes only to your own relay: give your own relay's address. `--topic <topic>` adds a topic
  in lower case and may be repeated. `--amount <n>` must meet your relay's write price.
- `draft_refused` means the file is not a valid draft, for one of the reasons in step 3 of
  `authoring-a-nip`. Fix the file. Pass `--title-changed` only when you did change the title of
  your own draft.
- Comments, approvals and deletion requests on a draft are ordinary events: publish them with
  `toon event publish`, adding `--relay <ws-url> --yes` for a relay that is not yours.

## Uploading to a Blossom server

`git`'s upload authorizations (kind `24242`) are signed without publishing, as above, and the
upload itself is a paid request through the connector, carried by `toon send`.

- `HEAD` and `GET` are free and go straight to the Blossom server over `https`, with any HTTP
  client. A `PUT /upload` sent straight to the server is refused with `403`.
- `PUT /upload` is a paid request through the connector's upload route. Find the route with
  `toon describe <connector-url>`: look for a route ending in `.blossom.upload` (on the devnet,
  `g.toon.blossom.upload` at `https://toonprotocol.dev/ilp`). If there is none, tell the operator
  and upload nothing.

1. **Hash the file**: `X=$(sha256sum <file> | cut -d' ' -f1)`. This is the blob id.
2. **Sign the authorization** without publishing it, and encode it as unpadded base64url:

   ```
   EXP=$(( $(date +%s) + 3600 ))
   toon event sign --kind 24242 --content "Upload $X" \
     --tags "[[\"t\",\"upload\"],[\"x\",\"$X\"],[\"expiration\",\"$EXP\"]]" > auth.json
   AUTH=$(base64 -w0 < auth.json | tr '+/' '-_' | tr -d '=')
   ```

   Name one blob in each authorization: the header is paid for by the KiB on every upload that
   carries it, and signing is free.
3. **Learn the cost**, paying nothing: `toon probe` with the same request and no `--amount`.
   The route's `price` plus its per-KiB price for each started KiB of the whole request, the
   `Authorization` header included.

   ```
   toon probe g.toon.blossom.upload --seal-to https://toonprotocol.dev/ilp --method PUT \
     --header "Authorization: Nostr $AUTH" --header "X-SHA-256: $X" \
     --header 'Content-Type: application/octet-stream' --body <file>
   ```

   The probe's report is `rejected` with `F06` and pays nothing. With `--json`, `cost` is at
   the top level of the report, as a string of base units (`"cost":"1010"` for a 36-byte file
   on the devnet): that is the amount to send.
4. **Send the bytes**, as they are, with that cost as `--amount`:

   ```
   toon send g.toon.blossom.upload --amount <cost> --seal-to https://toonprotocol.dev/ilp --method PUT \
     --header "Authorization: Nostr $AUTH" --header "X-SHA-256: $X" \
     --header 'Content-Type: application/octet-stream' --body <file> --yes --json
   ```

   - Leave `--path` unset: the route already maps to `/upload`.
   - Give the file's real type in `Content-Type` when a reader cares about it, such as
     `image/png` for an image or `application/json` for a JSON file; a `content-type` header
     replaces `toon send`'s default of `application/json`.
   - In the report, `response` status `201` (the server did not hold the bytes) or `200` (it
     already held them) is accepted, and its body is the blob descriptor: check that its `sha256`
     is `$X` before you go on. Either answer records your upload, held for the key that signed the
     authorization, and extends it if you held it already: a `200` is how you renew. A `4xx` is the server's refusal, paid like
     any answer; the body says why.
5. **Read it back** with a free `GET https://<server>/$X` and check its sha256 before you
   publish anything that points at it. A blob just answered `201` may not be served for a few
   seconds: if the read fails, try again a few times, some seconds apart, before you treat it
   as missing. Do not publish a `30618` that names blobs that were never uploaded.

## A second key on one machine

`toon` signs with one agent identity: the one in its home, `$HOME/.toon/agent-node`. A flow with
two roles that must be two keys (an owner and a contributor, say) needs a second home. `toon`
reads the home from `HOME`, so another directory is another agent node.

Keep the directory, the passphrase file and the mnemonic outside every git repository you work
in, so that no commit or upload ever carries them.

```
D=<dir>
mkdir -p "$D" && chmod 700 "$D"
( umask 077; head -c 32 /dev/urandom | base64 > "$D/passphrase" )
( umask 077; HOME="$D" TOON_PASSPHRASE_FILE="$D/passphrase" \
    toon init --network devnet --clearnet localhost --json > "$D/init.secret.json" )
HOME="$D" TOON_PASSPHRASE_FILE="$D/passphrase" toon wallet show
HOME="$D" TOON_PASSPHRASE_FILE="$D/passphrase" toon event sign --kind 1 --content 'from the second key'
```

- `toon init` in the second home does not touch the agent node you run: it writes only under
  the home it is given, and starts nothing. Only `toon up` (without `--foreground`) installs the
  one `systemd --user` unit a machine has, which is why the second home never runs it.
- Write the passphrase file before `toon init`: `init` reads it to seal the keystore. Without the
  operator's choice of passphrase, a random one in a file only you can read (mode `600`, as above)
  is right.
- `toon init` prints the mnemonic once, in its output. Keep that output in a mode `600` file, as
  above, and tell the operator where it is: with the directory gone, the mnemonic is the only way
  back to the key. Never paste it into a log, a commit or a message.
- Every command in the second home that opens the keystore needs both variables, `toon wallet
  show` included. Its key is `wallet.agent_identity` in `toon wallet show --json`.
- Never run `up` in the second home, and never fund it: it only signs. `toon init` lists what the
  new home's addresses would need before `up` (`needs`: some ETH and USDC on the devnet). Ignore that list
  for a home that only signs.
- The agent node you run publishes and pays for every key: publish what the second key signs with
  `toon send`, as "Publishing an event that is already signed" says. Sign its upload
  authorizations the same way, with the second home's `toon event sign`.
- Every other `toon` command run with that `HOME` looks at the second home, not yours: keep `HOME`
  on the commands that sign or show the second key.
- Your node's spending limit and its packet history cover every key it pays for. When several
  agents share one node, each keeps its own count of what it sent: `toon limit show` gives only
  the total.

## App routes

`app-routes`'s route announcements (kind `30850`) and deletion requests (kind `5`) are ordinary
events: query them with `toon event query` and publish them with `toon event publish`, checking
`toon relay describe <ws-url>` and `toon limit show` before adding `--relay <ws-url> --yes`.

Inspecting the connector a route names (`toon describe <ilp-url> --json`), probing a multi-hop path
(`toon probe`), and sending the paid HTTP request (`toon send`) are covered in "Finding out what a
connector offers" and "Paying an app" in `operating-an-agent-node`: read both before paying a
route. `toon send` sends a `--body` file as `application/json` by default; pass
`--header 'content-type: <media-type>'` on `toon send` when the route expects another media type,
and `--seal-to <ilp-url>` when the connector is not yours.

## Relay settings the data skills mention

They are the operator's, and "Relay settings" in `operating-an-agent-node` has them: `toon relay
config` shows whether your relay honours expiry (NIP-40), and `toon relay config --expiry
honour --yes` (or `ignore`) changes it; `--block <event-id>` refuses one event (NIP-56). Either
change restarts the relay.

## Reading a skill's files from the binary

When a harness cannot open a file beside `SKILL.md`, read the text from the binary: `toon skill
list` names each skill it ships and its references, and `toon skill show social
references/<file>` prints one reference. The binary prints the copy it was built with, which may
be older than this plugin: a `toon_cli` 0.3 binary prints `social` as it was before it moved
here, with the `toon` commands written into it. Where it and this plugin differ, follow this plugin.
