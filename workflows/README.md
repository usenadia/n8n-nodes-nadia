# Workflow templates

Ready-to-import n8n workflows built on the `n8n-nodes-nadia` community node.
They are also what we submit to the [n8n template library](https://n8n.io/workflows/)
— each listing is a page someone else maintains that links back to us.

| Workflow | File | What it does |
|---|---|---|
| Schedule social posts from an RSS feed with AI captions in Nadia | `rss-to-scheduled-post.json` | Hourly feed read → AI caption → post scheduled in the next free slot |
| Send a Slack message for every post Nadia publishes | `published-post-to-slack.json` | **Trigger** on `post.published` → one Slack message per publication |
| Log Instagram DMs from Nadia to Google Sheets | `dm-to-google-sheets.json` | **Trigger** on `dm.received` → one row per inbound DM |
| Add emails captured by Nadia Instagram automations to Mailchimp | `email-captured-to-mailchimp.json` | **Trigger** on `automation.email_captured` → member created with the keyword as a tag, or tagged if already subscribed |

## Importing one

Workflows → **Import from File** → pick the `.json` → then:

1. add the **Nadia** credential (API key from Settings → API & MCP, host
   `https://app.usenadia.com/api`),
2. open the Nadia node and pick your channel from the dropdown — the
   provider settings load from the API right after,
3. add the other credentials the workflow uses (Slack, Google, the model).

A workflow built on **Nadia Trigger** registers its webhook when you activate
it, so activate it last. n8n has to be reachable from the internet over HTTPS;
the API refuses private and non-HTTPS webhook URLs.

## Conventions

`node scripts/check-n8n-workflows.mjs` (run in CI) enforces what n8n checks at
submission: exactly one yellow overview sticky of 100–300 words containing
`### How it works` and `### Setup`, white (`color: 7`) section stickies under
50 words, no overlapping nodes, no placeholder text, and every connection
pointing at a node that exists. It also checks the rules for templates built on
a community node and the hygiene n8n asks of every template:

- the overview sticky names the community node and says it is **verified by
  n8n** (since 2026-12-15), and never asks for
  `N8N_UNVERIFIED_PACKAGES_ENABLED`: n8n 3.0 turned that setting off;
- no node keeps its default name (`Google Sheets`, `Nadia`, `HTTP Request`…);
- no `webhookId` (a fixed one collides between two imports), no API key typed
  into an HTTP header (use a credential), no picked spreadsheet, Slack channel
  or Nadia channel, no e-mail address.

n8n reviews a template against **n8n 3.0 itself** and sends it back as "not
compatible with n8n 3.0" without naming the node. The Mailchimp one came back
three times (2026-12-13, twice on 2026-12-15) for a Mailchimp node on
typeVersion 1.1: that version only exists since n8n 3.3.0, and the n8n 3.0.0
editor draws such a node as unknown (no icon, no outputs) even though it runs.
The check holds the line since then:

- every built-in node is exactly on the latest version **n8n 3.0.0** knows
  (Set 3.5, If and Filter 2.4 with `conditions.options.version` 4, Schedule
  Trigger 1.4, RSS Read 1.2, Slack 2.7, Google Sheets 4.7, Mailchimp 1, Basic
  LLM Chain 1.9, OpenAI Chat Model 1.3): the table is `TYPE_VERSION` in the
  script, read in the n8n repo at the tag `n8n@3.0.0`
  (`packages/nodes-base/nodes/<Node>/<Node>.node.ts`, `defaultVersion` or the
  highest of `version`), and a built-in node missing from it fails until it is
  recorded. Never take the version a newer n8n writes when you add the node:
  compare with 3.0.0;
- nothing n8n 3.0 removed or changed (its migration report's rules): no
  removed node (Function, Item Lists, Cron…), no AI Agent below 2, no
  `$getPairedItem`, no Execute Sub-workflow from a file or a URL, no "Always
  Output Data" on a node with several outputs.

All four templates were imported into n8n 3.5.6 and run there on 2026-12-13.
The Mailchimp one was run again on 2026-12-17 on a fresh n8n **3.0.0** and a
fresh n8n 3.5.6, default settings: node 0.7.0 installed from the nodes panel
route, five cases (new address, known address, malformed address, wrong
signature, second contact) against a fake Nadia API and a fake Mailchimp, and
the editor of each opened to see every node drawn.
Before sending a template: run it and open its editor on
`docker.n8n.io/n8nio/n8n:3.0.0`, not only on the latest image.

Values the user has to fill go in a **Set** node named `Your settings` when
there is more than a picker to set (feed URL, template id).

### Images

n8n.io cannot draw community nodes in its workflow preview, so every
description opens with a screenshot of the canvas. One PNG per template, named
after it: `images/<template>.png` (for example
`images/rss-to-scheduled-post.png`), a capture of the whole canvas at
1600 px wide or more. The PNGs are not part of the npm package (`files` is
`dist`, and the build copies icons from `nodes/` and `credentials/` only).

## Submitting to n8n.io

1. Create a creator account on <https://creators.n8n.io/register> (once).
2. Import the template in a self-hosted n8n with the node installed, check it
   runs, and take the screenshot (see *Images*).
3. In the Creator Portal, submit **one template at a time**: an unverified
   creator only has one template in review, and the next one waits until it is
   accepted. Paste the title and the description from
   [`SUBMISSIONS.md`](SUBMISSIONS.md), then upload the JSON.
4. Once it is published, put its link in the table below.

## Published on n8n.io

| Workflow | Link |
|---|---|
| `rss-to-scheduled-post.json` | _pending submission_ |
| `published-post-to-slack.json` | _pending submission_ |
| `dm-to-google-sheets.json` | _pending submission_ |
| `email-captured-to-mailchimp.json` | submitted 2026-12-13 (portal id 25033), sent back three times ("not compatible with n8n 3.0": Mailchimp nodes on 1.1, unknown to n8n 3.0.0), resubmitted 2026-12-17 with Mailchimp on version 1, under human review |
