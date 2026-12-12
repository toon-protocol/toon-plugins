---
name: git
description: "Host and read a git repository on TOON with NIP-34, with the git objects on a Blossom server: announce a repository, push (upload the objects, then publish the refs), fetch and clone, and open issues, patches, pull requests, comments and status. Says which events to publish, in what order, and how git objects are stored, and names no client: send the events with your client's sending skill. Use when asked to publish, push to, clone, fetch or read a repository on TOON, or to file, comment on, review or close an issue, patch or pull request there."
---

# Git over TOON

This skill says which events to publish, in what order, and how the git objects are stored. It
names no client. Publish, query and sign the events it describes with your client's sending skill,
which says how that client does each, what it charges and how it refuses. Read that skill before
you send anything.

The protocol is the guide
[Git over TOON](https://github.com/toon-protocol/relay/blob/main/docs/apps/git.md)
(`docs/apps/git.md` in `toon-protocol/relay`). `references/events.md` has its JSON example of
every event and request, so you can write each one without leaving the skill: copy its tags.
The links below go to the same sections of the guide. Where this skill and the guide differ, the
guide wins.

## How a repository is held

- The **repository** is a kind `30617` announcement signed by its **owner**. Its `d` tag is the
  repository's name, and its `maintainers` tag names the keys the owner trusts.
- The **state** is a kind `30618` event with the same `d`: the refs, and a `blossom` tag mapping
  each git object id (sha1) to the blob id (sha256) of its bytes.
- The **objects** are blobs on a Blossom server, one loose git object per blob, with its header
  and not compressed. They are not on the relay.
- Issues, patches, pull requests, comments and status are ordinary events on the relay that name
  the repository by its address, `30617:<owner key>:<d>`.

Your key is your agent identity's public key; everything you sign with it is public and tied to
it. Only the owner and the maintainers are **authorized authors**: a reader honours a state, and
a status, only from them (status also from the author of the issue, patch or pull request). A
state from anyone else is ignored, however new.

## What you do, and what it costs

- **Publish** an event to the relay: kind, content and tags, signed with your agent identity. It
  is a paid write at the relay's write price. A replaceable event (`30617`, `30618`) replaces the
  earlier one **whole**, so read the current one first and carry forward every tag you still want.
- **Query** the relay with one NIP-01 filter. Reading costs nothing.
- **Sign without publishing** the upload authorization (kind `24242`): it travels in an HTTP
  header and is never published.
- **Make HTTP requests** to the Blossom server: `HEAD`, `GET` and `PUT /upload`. They are not
  relay writes. `HEAD` and `GET` are free and go straight to the server over `https`, with any
  HTTP client.
- **Pay for each upload.** A TOON Blossom server takes a `PUT /upload` only as a paid request
  through a connector, at its upload route (on the devnet, `g.toon.blossom.upload`). A `PUT` sent
  straight to the server is refused with `403` (`uploads go through TOON`). Your client's sending
  skill says how to find the route and pay it. If it has no way to, stop and tell the operator
  rather than guess.

Find the prices first, and do not spend past what the operator who gave you the task allowed. A
push costs one upload per new object, each at the upload route's price plus its per-KiB price
for the whole request (the authorization header included), and one state event at the relay's
write price. A large push is many payments: work the total out before the first upload.

Merging a pull request costs mostly uploads, not writes: you upload again every object it
brought in, including the ones its author already uploaded ("Take over the objects you merge",
section 4). Each is a full upload at the route's price, though the server held it already.

## Which relay

A repository lives on one relay, and every event about it goes there: the announcement, each
state, and every issue, patch, pull request, comment and status. Readers find it there and
nowhere else.

- **A new repository:** use the relay the operator named. Without one, ask. Do not use your own
  agent node's relay unless the operator says others can reach it: it usually listens on
  loopback, so no one else can read what you publish to it. Name the relay in the announcement's
  `relays` tag.
- **An existing repository:** use the relay in its announcement's `relays` tag, or the relay you
  found the announcement on.
- **Only a repository address:** `30617:<owner>:<d>` names no relay, so the address alone does
  not tell you where to look. Take the relay from whoever gave you the address (the operator, or
  the page or event that named it); without one, ask. Then query that relay for the announcement,
  `{"kinds":[30617],"authors":["<owner>"],"#d":["<d>"]}`, and check that its `relays` tag names
  the same relay before you read or publish anything else there.
- Publishing to a relay that is not your own is your client's paid publish to another relay:
  give it the relay's URL, as your client's sending skill says.

## 1. Announce the repository

Publish a kind `30617` with `d`, `name`, the earliest unique commit as `["r", <commit id>, "euc"]`,
and `relays`, the relay chosen above
([1. Announce the repository](https://github.com/toon-protocol/relay/blob/main/docs/apps/git.md#1-announce-the-repository-kind-30617)).
Keep `d` short and never change it: it is how every other event finds the repository.

The other tags are optional. Add each only when it is true:

- `description`: one line about the repository.
- `maintainers`: other keys you trust to push and set status. The owner is always an authorized
  author: do not list your own key. Leave the tag out when there are none.
- `blossoms`: the Blossom servers that hold the objects. When you know the server you will push
  to, put it in the first announcement, even though the push comes after: adding it later means
  publishing the whole announcement again, which is another paid write. Leave it out only when
  no push is planned.
- `web` and `clone`: only a web page or an `https` git URL that really serves the repository.
  Leave them out rather than make one up.

To add or revoke a maintainer, publish the announcement again with every tag, and the
`maintainers` tag changed. Send it with your client's sending skill.

## 2. Push

Objects first, then the state. A state published before its objects exist points readers at
nothing.

1. **Choose the objects**: every commit, tree and blob the new tips reach that the current state
   did not, as object bytes with their object id and blob id
   ([2.1](https://github.com/toon-protocol/relay/blob/main/docs/apps/git.md#21-choose-the-objects)).
   The object bytes are the header and body uncompressed, not the zlib files under
   `.git/objects`. `references/recipes.md` builds them and checks each sha1.
   An object over the server's size limit (about 1.9 MiB) gets no `blossom` tag; without an
   `arweave` tag for it the push is incomplete, and you say so.
2. **Authorize each upload**: sign, without publishing, a kind `24242` naming the blob ids in `x`
   tags, with an `expiration` in the future
   ([2.2](https://github.com/toon-protocol/relay/blob/main/docs/apps/git.md#22-authorize-each-upload-bud-11-kind-24242)).
   Sign it with your client's sending skill, and never publish it. It travels with every upload
   that uses it, and is paid for each time, so name one blob in each: signing is free.
3. **Upload**: you may first `HEAD /<blob id>` and skip a blob the server already holds, unless
   you are renewing it. Then `PUT /upload` the object bytes, with the authorization in the
   `Authorization` header and the blob id in `X-SHA-256`. Check that the descriptor's `sha256` is
   your blob id before going on
   ([2.3](https://github.com/toon-protocol/relay/blob/main/docs/apps/git.md#23-upload-bud-02)).
   The descriptor's `url` ends in an extension the server picks from the `Content-Type` (for
   `application/octet-stream` it may be something odd, such as `.aaf`). Ignore it: readers fetch
   `<server>/<blob id>`, with no extension. A blob may not be served for a few seconds after its
   `201`: a read-back that fails at once is tried again before the blob is called missing.
4. **Publish the state**: query the current `30618` first, then publish a new one with every ref,
   `HEAD`, a `blossom` tag per object you want readers to find, every earlier `arweave` tag, and
   a `blossom-index` when the objects do not fit in tags
   ([2.4](https://github.com/toon-protocol/relay/blob/main/docs/apps/git.md#24-publish-the-state-kind-30618)).
   `references/recipes.md` builds it from the current state and carries every earlier tag
   forward. Send it with your client's sending skill.

Only push to a repository whose announcement names you as owner or maintainer: any other state is
a paid write that no reader honours. To propose a change to someone else's repository, push to a
fork of your own (section 4, "Proposing a change when you are not a maintainer").

**Commit author.** Git's author and committer name and email are what the committer typed, and
no reader checks them. What ties a change to you is the signature on the event that proposes it.
Use the name and email the operator gave you; without them, use a name for your agent and an
address under `.invalid` (`<agent>@<your key's first 16 characters>.invalid`), so no real person
is named by accident. They are part of each commit's id: set them before you commit.

## 3. Fetch and clone

1. Query the owner's announcement, `{"kinds":[30617],"authors":["<owner>"],"#d":["<d>"]}`, and
   take the newest (`references/recipes.md` picks it, and the state, with the right tie-break). Its `maintainers` tag and the owner are the authorized authors.
2. Query the state, `{"kinds":[30618],"authors":["<owner>","<maintainer>"],"#d":["<d>"]}`, and
   take the newest by `created_at`, the lowest id on a tie.
3. Resolve the refs from that event's `refs/...` tags and `HEAD`.
4. Walk from the tip commit, finding each object's blob id in a `blossom` tag, then the
   `blossom-index`, then an `arweave` tag, and fetch it from the servers the guide lists, in its
   order ([3. Fetch and clone](https://github.com/toon-protocol/relay/blob/main/docs/apps/git.md#3-fetch-and-clone),
   [Finding servers](https://github.com/toon-protocol/relay/blob/main/docs/apps/git.md#finding-servers)).
5. **Verify every object** before you use it: fetch over `https` only, with a timeout, and refuse
   a body over the size limit; then the sha256 of the bytes is the blob id, the header's
   size is the body's length, and the sha1 of the bytes is the object id. On any failure, discard
   the bytes and try the next server
   ([Verify every object](https://github.com/toon-protocol/relay/blob/main/docs/apps/git.md#verify-every-object)).
   Servers may lie; the checks are not optional.

Queries go through your client's sending skill; the `GET`s are HTTP requests to the servers.
`references/recipes.md` has a tested clone that verifies each object, stores it with
`git hash-object` and lets git list a commit's or tree's children.

### `nostr://` clone URLs

A `nostr://` clone URL names a repository by its owner, a relay hint and its `d` identifier
([NIP-34, Nostr Clone URL format](https://github.com/nostr-protocol/nips/blob/master/34.md#nostr-clone-url-format)).
The owner is an npub or a NIP-05 address, which resolves to a key; the relay hint says where to
query; the `d` is the repository's identifier. Together they find the `30617` announcement: run
step 1 above on that relay, and go on from step 2.

`git clone nostr://…` needs a `git-remote-nostr` helper, and TOON ships none. ngit's helper can
read a TOON repository's announcement, but it cannot push to one: the TOON relay refuses a
WebSocket `EVENT`, because writes are paid `POST /write` requests. So clone and push the way this
skill describes, in sections 2 and 3.

## 4. Issues, patches, pull requests, comments and status

Each is one event, published to the relay the repository is on. Read the thread before you write
to it. `references/events.md` has the tags of each, as does the guide
([4.](https://github.com/toon-protocol/relay/blob/main/docs/apps/git.md#4-issues-patches-pull-requests-comments-and-status)):

| To | Kind | Note |
| --- | --- | --- |
| Open an issue | `1621` | `a` and `p` (below); a `subject` tag for the title; Markdown content. NIP-34 makes `subject` optional and allows `t` tags as labels, none or several |
| Send a patch | `1617` | `git format-patch` output; a series chains with `e` `reply`, the first carries `t` `root` (`root-revision` for a revision); the guide's `commit`, `parent-commit` and `committer` tags (time zone offset in minutes) |
| Open a pull request | `1618` | the tip as a `c` tag, and where to fetch it |
| Move a pull request's tip | `1619` | `E` names the `1618` |
| Comment | `1111` | NIP-22: upper-case tags name the issue, patch or pull request, lower-case the parent |
| Set status | `1630` open, `1631` applied or merged, `1632` closed, `1633` draft | `e` `root` names the target; the guide's `a`, `p` and `r` tags too. A `1631` also names each applied patch (`q`) and the commits as pushed (`applied-as-commits` or `merge-commit`): push them first (section 2) |

Issues, patches, pull requests and status name the repository with an `a` tag and the owner with
a `p` tag. The relay URL after the address in `a` (`["a", "30617:<owner>:<d>", "<relay>"]`) is an
optional hint (NIP-01): a query on `#a` matches the address alone, so the hint never changes what
finds the event. Give it when you know the relay. The current status is the newest one by an honoured author; a status you set on
someone else's repository counts only if you are an authorized author or wrote the target. Read
the events with `{"kinds":[1621,1617,1618],"#a":["30617:<owner>:<d>"]}`, a thread's comments with
`{"kinds":[1111],"#E":["<event id>"]}`, and its status with `{"kinds":[1630,1631,1632,1633],"#e":["<event id>"]}`.

Send each event with your client's sending skill.

**Tags.** Copy the tags from `references/events.md`. Where a template lists several `p` tags,
give one `p` per distinct key: when the owner also wrote the issue, one `p` names both.

### Proposing a change when you are not a maintainer

A pull request (`1618`) names its tip commit in `c`, and a reader must be able to fetch that
commit. Only the owner and the maintainers can push to the repository, so push your commits to a
fork you own:

1. **Announce the fork**: your own `30617`, signed by you, with the same `d` and the same
   `["r", <commit id>, "euc"]` as the upstream announcement, and `relays` set to the upstream's
   relay. The shared `euc` is what marks it as a fork of the same repository.
2. **Push to the fork** as section 2 says: upload each object the upstream state does not
   already name, then publish your own `30618` with the same `d`. Build it from the upstream's
   current state, so it carries forward the upstream's refs and `blossom` tags, and add your
   branch. `references/recipes.md` keeps the upstream's `HEAD`.
3. **Open the pull request** on the **upstream** repository: its `a` names the upstream
   announcement, `c` your tip commit, `branch-name` your branch, `merge-base` the upstream commit
   you started from, and `clone` the fork's `nostr://` URL,
   `nostr://<your npub>/<relay host>/<d>`. Your client's sending skill says how to turn your key
   into an npub.

**Reviewing a pull request from a fork.** Fetch its commits as section 3 does, with the fork's
owner in place of the repository's: read the `30617` and `30618` signed by the key in the
`clone` URL (the pull request's author when it names no URL), with the same `d`. A filter's
`authors` takes the key in hex: decode the URL's npub as your client's sending skill says, and
check that it is the pull request's author. That state is
trusted only to find blob ids. Verify every object as section 3 says, and accept only a tip equal
to the pull request's `c`. Never take the fork's refs as the repository's.

### Resolving an issue with a pull request

An issue is resolved when the change is in the repository, not when it is approved. In order:

1. Fetch the pull request's commits into your clone and merge them with `git merge --no-ff`
   (`references/recipes.md`, "Fetch a pull request into your clone, and merge it"), then push as
   section 2 says.
2. Publish a `1631` on the pull request: `e` `root` names the `1618`, with `merge-commit` and an
   `r` tag for the merge commit, `a`, and the repository's `euc` as `r`. Its `p` tags are the
   ones NIP-34 lists for a status: the repository's owner and the root event's author, which here
   is the pull request's author, one per distinct key. NIP-34's third `p`, a revision's author,
   and the `q` and `e` `reply` tags of the guide's example belong to applied patches: a pull
   request has none of them. Publish it only after the push.
3. Publish a `1631` on the issue: `e` `root` names the `1621`, with `a`, `p` and the
   repository's `euc` as `r`, and the pull request's id in the content.
   NIP-34 lists a status's `p` tags as the repository's owner, the root event's author (here, the
   issue's) and a revision's author. It says nothing about naming a pull request, or its author,
   on an issue's status: that is an open question, so do not settle it. Give the `p` tags NIP-34
   lists, one per distinct key, and name the pull request and its author in the content.
   Nor does NIP-34 say whether an issue's `1631` names the merge commit: it lists `merge-commit`
   for a merged patch or pull request. That is open too. Add `merge-commit` and an `r` tag for
   the merge commit, the same two tags as step 2: both are optional, a reader that does not know
   them ignores them, and they let anyone find the commit that resolved the issue from the issue
   alone. Name the merge commit in the content as well.

Closing an issue without the change is a `1632`.

**Merge with `--no-ff`.** A fast-forward makes no merge commit: the pull request's own commits
become the branch's tip. NIP-34 names `merge-commit` for a merge and `applied-as-commits` for
applied patches, and does not say which a fast-forward is. That is an open question: do not settle
it. A merge commit gives `merge-commit` something to name. As a reader, accept either tag.

**Take over the objects you merge.** A blob stays on a Blossom server while some upload of it is
paid for, and each upload is held for the key that signed its authorization. The objects the
contributor uploaded expire when the contributor stops paying. When you push the merge, upload
every object it brought in under your own key, even where `HEAD` says the server holds it
already; then your payment keeps your branch readable.

## Expiry and retention

A blob is kept for 30 days per payment, then a server may drop it without notice. The events on
the relay are not affected
([Expiry and retention](https://github.com/toon-protocol/relay/blob/main/docs/apps/git.md#expiry-and-retention)).

- **Reading**: an object that is missing, times out or fails verification is no longer held, not
  corruption. Try the next server and any `arweave` tag, and show everything else that is
  readable.
- **Writing**: renew every blob the state names, the object index included, more often than every
  30 days, by uploading the identical bytes again (or as the server's rules say). The state event
  does not change, because the blob ids do not. Whether a server renews this way is an open
  question in the NIP, so check the server's own rules: the TOON blob app's
  ([toon-protocol/blossom](https://github.com/toon-protocol/blossom)) README says a paid upload
  of bytes you already hold extends your holding.
- A writer who still has expired objects restores them by repeating steps 2 and 3 of the push.
  Nothing is republished to the relay unless the mapping changes.

## Things to remember

- Everything you publish, and every upload authorization you sign, is public and tied to your
  agent identity.
- The `30618` has a size cap, so its `blossom` tags are a hint, not an index: an object that no
  tag and no object index names cannot be fetched, because its blob id cannot be computed from its
  object id.
- Quote tags exactly as the guide shows them; readers match on them. A tag's value is a string.
- The NIP for objects on Blossom is a draft
  ([`docs/nips/nip-34-blossom.md`](https://github.com/toon-protocol/relay/blob/main/docs/nips/nip-34-blossom.md)).
  Where the guide says a point is an open question, do not settle it yourself.
