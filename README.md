# n8n-nodes-nadia

n8n community node for [Nadia](https://usenadia.com) — schedule social posts,
answer comments and DMs, upload media, read analytics, and start a workflow
when a post is published or a comment or DM comes in.

Two nodes ship in this package:

| Node | What it does |
|---|---|
| **Nadia** | actions — create posts, answer comments and DMs, upload media, list channels, read analytics. Also available to the AI Agent as a tool. |
| **Nadia Trigger** | starts a workflow on a Nadia event: a post published, failed, waiting or scheduled, a post sent for approval, approved or refused, a channel to reconnect, a comment, a DM, an automation (20 events). It registers its own webhook, so there is nothing to set up in the app. |

## Installation

The node is verified by n8n, on n8n Cloud and self-hosted: search for "Nadia" in
the nodes panel and click **Install**. On a self-hosted n8n, Settings →
**Community Nodes** → **Install** → `n8n-nodes-nadia` works too. See n8n's
[community nodes installation guide](https://docs.n8n.io/integrations/community-nodes/installation-and-management/).

## Compatibility

Works on n8n 2.x and 3.x. Version 0.5.0 was installed from npm and run on
n8n 3.5.6, version 0.7.0 was loaded on it (credential test, actions, Trigger with signed deliveries); the
package is checked with the n8n 3 toolchain (`@n8n/node-cli` 1.5,
`n8n-workflow` 3.x, `@n8n/scan-community-package` 1.x). Requires Node.js 20.15
or later.

## Authentication

The node authenticates with a Nadia API key, sent in the `Authorization`
header of every call to the public API (`/public/v1`).

1. In Nadia, open **Settings → API** and copy your API key.
2. In n8n, create a **Nadia API** credential and fill in:

| Field | Notes |
|---|---|
| **API Key** | The key from Settings → API. An OAuth token (`pos_…`) works too. |
| **Host** | `https://app.usenadia.com/api` for the hosted app. |

Saving the credential calls `GET /public/v1/is-connected`, so a wrong key or
host fails right away. A host without `/api` fails with *Host must end with
/api*, and a node run with such a credential stops on the same message instead
of returning the app's login page.

> The API lives behind `/api`, so the host must end with it —
> `https://app.usenadia.com/api`, not `https://app.usenadia.com`. This is
> the single most common setup mistake.

## Usage

**Schedule a post.** Add a **Nadia** node, choose **Create Post**, pick a
**Channel** from the dropdown, write the **Content**, and either set a date or
turn on **Use Next Free Slot** to let Nadia book the next open slot of that
channel's posting schedule. The channel's own settings (TikTok posting method, Instagram
post type…) appear below once the channel is picked.

**Post with an image.** Put an **Upload File From URL** (or **Upload File**,
for binary data from a previous node) before **Create Post**. In **Create
Post**, open **Additional Fields → Media**, add a file and map its two fields:
**Media ID** `{{ $json.id }}` and **Media Path** `{{ $json.path }}`.

**React to what happens on your accounts.** Add a **Nadia Trigger**, tick the
events you want, and publish (activate) the workflow. Each delivery is one item: the
envelope described under [Trigger](#trigger), with the event payload in
`$json.data`.

**Answer comments and DMs.** Start from a **Nadia Trigger** on *Comment
Received* or *DM Received*, write the answer (an AI model, a table of
replies…), then send it with **Reply to Comment** or **Send Message**. See
[Comments and private messages](#comments-and-private-messages) for what to
map where.

**Let an AI Agent post for you.** The **Nadia** node is usable as a tool: attach
it to an **AI Agent** node and the agent can list channels, find a free slot and
schedule posts. On YouTube it only prepares a draft, which you approve in Nadia.

## Example workflows

Four ready-to-import workflows live in the
[`workflows/`](https://github.com/usenadia/n8n-nodes-nadia/tree/main/workflows)
folder of the repository (Workflows → **Import from File**):

| Workflow | What it does |
|---|---|
| [Schedule social posts from an RSS feed with AI captions](https://github.com/usenadia/n8n-nodes-nadia/blob/main/workflows/rss-to-scheduled-post.json) | hourly feed read → AI caption → post scheduled in the next free slot |
| [Send a Slack message for every post Nadia publishes](https://github.com/usenadia/n8n-nodes-nadia/blob/main/workflows/published-post-to-slack.json) | **Nadia Trigger** on `post.published` → one Slack message per publication |
| [Log Instagram DMs from Nadia to Google Sheets](https://github.com/usenadia/n8n-nodes-nadia/blob/main/workflows/dm-to-google-sheets.json) | **Nadia Trigger** on `dm.received` → one row per inbound DM |
| [Add emails captured by Nadia Instagram automations to Mailchimp](https://github.com/usenadia/n8n-nodes-nadia/blob/main/workflows/email-captured-to-mailchimp.json) | **Nadia Trigger** on `automation.email_captured` → member created with the keyword as a tag, or tagged if already subscribed |

## Operations

| Operation | Endpoint |
|---|---|
| Create Post | `POST /posts` (on YouTube, a draft to approve in Nadia; see below) |
| Get Posts | `GET /posts` |
| Delete Post | `DELETE /posts/:id` |
| Find Free Slot | `GET /find-slot/:id` |
| Upload File | `POST /uploads`, the parts, then `POST /uploads/:id/confirm` (binary from a previous node; see below) |
| Upload File From URL | `POST /upload-from-url` |
| Get Channels | `GET /integrations` |
| Get Workspaces | `GET /workspaces` |
| Get Channel Settings | `GET /integration-settings/:id` |
| Get Analytics | `GET /analytics/:id` |
| Get Comments | `GET /inbox/comments/:integrationId/:mediaId` |
| Reply to Comment | `POST /inbox/comments/:commentId/reply` |
| Get Conversation | `GET /inbox/:integrationId/:conversationId` |
| Send Message | `POST /inbox/:integrationId/send` |
| Create Card | `POST /contents` |
| Get Cards | `GET /contents` (filtered by stage in the node) |
| Move Card (deprecated: Nadia removes the columns on January 23, 2027) | `PUT /contents/:id/move` |
| Update Card | `PUT /contents/:id` |

### A YouTube post is a draft you approve in Nadia

On a YouTube channel, **Create Post** never publishes by itself. Whether
**Type** is **Schedule** or **Now**, Nadia keeps the video as a draft marked
**Waiting for approval**, in the calendar, under **To approve**. You read it there
(title, description, visibility, video) and approve it; only then does it go out,
at its date. If that date comes without your approval, nothing goes out: the post
goes back to **Draft**, and you schedule it again in the app.

The output of the node says so, with the link to that list: `approval` is
`PENDING`, and `warnings` holds the message and the link. Send it to yourself
with the next node (Slack, Telegram, an email…).

That draft is all the node does on YouTube. **Get Analytics**, **Get Comments**
and **Reply to Comment** refuse a YouTube channel, **Delete Post** refuses a video
that is online, and *Comment Received* never fires for YouTube: its statistics
and its comments are only available in the Nadia app. **Get Channels** and **Get
Posts** still give the channel's name and the link of a published video.

The approval is given in the Nadia app only: the node has no operation for it,
and Nadia refuses it to an API key. No setting turns it off. The rule comes from
Nadia, so it applies to every version of the node. The other networks go out as
before.

### Comments and private messages

Since 0.9.0. After a **Nadia Trigger**, set **Channel** to the expression
`{{ $json.data.integrationId }}` and map:

| Operation | Field | After *Comment Received* | After *DM Received* |
|---|---|---|---|
| Get Comments | **Media ID** | `{{ $json.data.mediaId }}` | |
| Reply to Comment | **Comment ID** | `{{ $json.data.comment.id }}` | |
| Get Conversation | **Conversation ID** | | `{{ $json.data.sender.id }}` |
| Send Message | **Recipient ID** | | `{{ $json.data.sender.id }}` |

- **Get Comments** returns one item per comment, the oldest first, your own
  replies included, on Instagram, a Facebook Page, Threads and TikTok (Bluesky
  and Mastodon have no such list: the Trigger brings their comments, and
  **Reply to Comment** answers them). Without a Trigger, **Media ID** is the `releaseId` of a post
  from **Get Posts**.
- **Get Conversation** returns one item: the person (`personId`,
  `participants`) and the messages under `messages.data`, the newest first, 50
  unless **Additional Options → Messages** says otherwise. The ID of the person works as the
  conversation ID; the event's own `conversationId` can be `null`.
- **Reply to Comment** is public at once, and **Send Message** leaves at once:
  put a human approval before them if a model writes the text.
- **Send Message** works on Instagram, Bluesky and Mastodon, and on the
  Messenger of a Facebook Page once Meta has granted it to the Page. Instagram and Messenger refuse a message more than 24
  hours after the person's last one; the node then fails with the reason, and
  nothing is sent.

### Delete Post deletes on the first call

Since 2026-12-04 the API never asks for a confirmation: Delete Post deletes
at once, whatever its **Confirmation** option says (the option stays in the
node, for a server that would still answer `428`).

A published post is online: turn on **Delete on the Network Too** to delete it
on its network and in Nadia, for good (since 0.8.0). Off, Nadia refuses it and
says where it is online; nothing is deleted. A post not published yet is
deleted either way.

### Upload File sends large videos in parts

Since 0.3.0, an MP4, JPEG, PNG, WebP or GIF goes in parts of 20 MB straight
to Nadia's storage: four parts at a time, a part cut by the network (or
answered by a 5xx or a 429) sent again, three tries, and the parts Nadia
says are missing sent again before it confirms. The parts go to the upload
host without your API key: the address Nadia hands out for that one file is
the authorisation. A server that does not take parts gets the whole file in
one `PUT`; a server without that route (an older release) and
any other image type (HEIC, which Nadia converts to JPEG; AVIF…) go whole
through `POST /upload`, as before. A MOV or an M4V is converted on neither
path: Nadia refuses it (`415`), convert it to MP4 first. The output is the
same: the media, with `id` and `path`.

### Channels and workspaces are dropdowns

You never paste a UUID. **Channel** is loaded from your account, and picking a
**Workspace** first narrows the list to that workspace's channels (a channel
belongs to exactly one workspace). **Get Posts** filters by workspace the same
way.

Since 0.2.0 the operation is **Get Workspaces** (`GET /workspaces`, each item
`{ id, name, channels }`) and the parameter is **Workspace** (`workspaceId`),
renamed from 0.1.x: a workflow saved with 0.1.x must pick its workspace again.

### Per-provider settings are read from the API

Each network has its own settings (TikTok: posting method, comments, duets…).
The node reads them live from `GET /integration-settings/:id` and renders them
as real fields (a setting with a fixed list of values is a dropdown), so they
stay in step with the app without a release here.

A setting left empty takes the channel's **post defaults** (in Nadia, Settings →
Post defaults), when it has one. A setting with a default starts out of the
list: add it to send another value for this post, which wins.

> **The settings shown belong to another channel, or none appear?** Close the
> node and open it again: n8n reloads them for the selected channel then. In
> place, n8n reloads them on a channel change only while no other field of the
> node holds an expression — as soon as **Content** is `{{ $json… }}`, as in
> the example workflows, the reload waits for the next opening (or for
> **Refresh** in the settings menu, the ⋮ next to *Values to Send*).
>
> Right after you add the node, the dropdowns may read *Error fetching options*
> (n8n loads them before it attaches the credential): close and reopen the node.

### Attaching media

Chain an **Upload File** (or **Upload File From URL**) node, then under
**Additional Fields → Media** add one file per upload, with its **Media ID**
and **Media Path**. Both are required — the node refuses an ID alone rather
than scheduling a post without its image. When the number of files changes
from one post to the next, use **Additional Fields → Media Input Field**
instead: the name of a field of the input item that holds a list of
`{ id, path }` objects.

### Version 2 of the nodes (0.7.0)

Since 0.7.0 both nodes are at version 2: every optional field sits in a
collection (**Additional Fields**, **Filters**, **Additional Options**), and
**Media** is typed fields instead of JSON. A workflow built before keeps its
version 1 nodes, with the same fields and the same behaviour: nothing to
change. A node added from 0.7.0 on is version 2.

## Trigger

Pick the events and, optionally, the channels (**Additional Options →
Channels**). On activation the node registers a webhook on your account and
stores the signing secret; on deactivation it removes it. If Nadia cannot be
reached when n8n checks the webhook, the activation fails with the error
instead of registering a second one.

Every delivery is an envelope:

```json
{
  "type": "post.failed",
  "id": "4f2…",
  "timestamp": "2026-12-14T10:00:00.000Z",
  "workspace_id": "…",
  "data": { }
}
```

and is signed as [Standard Webhooks](https://www.standardwebhooks.com) says:
`webhook-signature` is `v1,` plus the base64 HMAC-SHA256 of
`<webhook-id>.<webhook-timestamp>.<raw body>`, keyed with the secret's part
after `whsec_` decoded from base64. The node checks it by default; turn
**Additional Options → Verify Signature** off only if you put something in front of n8n that
rewrites the body. The `data` of each event:
[usenadia.com/docs/public-api/webhooks](https://usenadia.com/docs/public-api/webhooks#what-each-event-carries).

A delivery that fails the check starts no execution: the node answers **401**
(signature does not match) or **400** (signature headers missing). Nadia does
not retry a 4xx (other than 408 and 429), so a wrong secret costs one request,
not eight.

## Development

```bash
pnpm install --ignore-workspace
pnpm build
pnpm lint
pnpm test
```

Inside the Nadia monorepo, two more checks run from the repository root:
`node scripts/n8n-scan.mjs` (n8n's official community-package scanner, run on
the packed tarball before it is published) and
`node scripts/check-n8n-contract.mjs` (every endpoint this node calls still
exists in the API).

`lint` is n8n's own `n8n-node lint` (from `@n8n/node-cli`), in strict mode:
`eslint.config.mjs` must stay the default one it generates.

## Resources

- [Nadia n8n node documentation](https://usenadia.com/docs/integrations/n8n)
- [Nadia public API documentation](https://usenadia.com/docs/public-api)
- [n8n community nodes documentation](https://docs.n8n.io/integrations/#community-nodes)

## Licence

MIT. Derived in part from upstream's n8n node (MIT).
