# Template submissions

Ready to paste into the n8n Creator Portal (<https://creators.n8n.io>), one
template at a time. For each one: the **title** goes in the title field, the
**description** block goes in the description field as is, and the workflow
JSON is the file next to this one.

The description opens with a screenshot of the canvas because n8n.io cannot
render community nodes in its workflow preview. The image URL points at the
public mirror; it resolves once `images/<name>.png` is committed here and the
next `n8n-v*` tag has pushed it there. Uploading the image in the portal's
editor instead works just as well: replace the URL with the one it gives.

---

## 1. RSS to scheduled post

**File** `rss-to-scheduled-post.json`

**Title** Schedule social posts from an RSS feed with AI captions in Nadia

**Description**

```markdown
![Workflow](https://raw.githubusercontent.com/usenadia/n8n-nodes-nadia/main/workflows/images/rss-to-scheduled-post.png)

> **Community node.** This template uses `n8n-nodes-nadia`, verified by n8n: it installs on n8n Cloud and on self-hosted n8n 3 with the default settings. In the nodes panel, search for "Nadia" and click Install. [Installation guide](https://usenadia.com/docs/integrations/n8n).

## Who is this for

Blogs, newsletters and media sites that want every new article on their social accounts without writing each post by hand.

## What it does

Every hour the workflow reads your RSS feed, keeps only the items published since the last run, asks an AI model for a short caption, and schedules each post on a Nadia channel (Instagram, TikTok or any network you connect) in the next free slot of that channel's posting schedule. Ten articles at once do not become ten posts in ten minutes: Nadia spreads them over your slots.

## How it works

1. A Schedule Trigger fires every hour.
2. A Set node holds the feed URL, and RSS Read fetches the feed.
3. A Filter drops items older than one hour, so nothing is posted twice.
4. A Basic LLM Chain writes the caption from the title and summary.
5. The Nadia node creates the post with Use Next Free Slot turned on.

## Setup

1. Create a Nadia credential: API key from Settings -> Developers, host `https://app.usenadia.com/api`.
2. Put your feed URL in **Your settings**.
3. Add an OpenAI credential to **Caption model**, or swap in any chat model.
4. In **Schedule the post**, pick your channel, then close and reopen the node: its settings load at that moment. Fill them.

## Requirements

A Nadia account with at least one connected channel, and an OpenAI (or other LLM) API key.
```

---

## 2. Published post to Slack

**File** `published-post-to-slack.json`

**Title** Send a Slack message for every post Nadia publishes

**Description**

```markdown
![Workflow](https://raw.githubusercontent.com/usenadia/n8n-nodes-nadia/main/workflows/images/published-post-to-slack.png)

> **Community node.** This template uses `n8n-nodes-nadia`, verified by n8n: it installs on n8n Cloud and on self-hosted n8n 3 with the default settings. In the nodes panel, search for "Nadia" and click Install. [Installation guide](https://usenadia.com/docs/integrations/n8n).

## Who is this for

Social media teams and agencies who schedule posts in Nadia and want the rest of the team to see each one the moment it goes live.

## What it does

Scheduled posts go out while nobody is watching. This workflow turns every publication into one Slack message with the channel name, the text of the post and a link to it on the network, so the team knows what the account said without opening another app.

## How it works

1. The Nadia Trigger receives a signed `post.published` event. It registers its own webhook in Nadia when you activate the workflow and removes it when you deactivate it, and it checks the signature of every delivery.
2. A Set node flattens the event into the three fields the message needs, and turns the HTML of the post into plain text.
3. The Slack node posts the message to the channel you pick.

## Setup

1. Create a Nadia credential: API key from Settings -> Developers, host `https://app.usenadia.com/api`.
2. Add a Slack credential to **Post to Slack** and choose a channel. On n8n 3 the Slack API credential asks for the bot token and the Signing Secret of your Slack app (Basic Information).
3. Activate the workflow. n8n must be reachable from the internet over HTTPS, since Nadia refuses private webhook URLs.

## Customize

Pick channels on the trigger to follow only some accounts, or add the `automation.triggered` event to hear about comment automations too.
```

---

## 3. DM to Google Sheets

**File** `dm-to-google-sheets.json`

**Title** Log Instagram DMs from Nadia to Google Sheets

**Description**

```markdown
![Workflow](https://raw.githubusercontent.com/usenadia/n8n-nodes-nadia/main/workflows/images/dm-to-google-sheets.png)

> **Community node.** This template uses `n8n-nodes-nadia`, verified by n8n: it installs on n8n Cloud and on self-hosted n8n 3 with the default settings. In the nodes panel, search for "Nadia" and click Install. [Installation guide](https://usenadia.com/docs/integrations/n8n).

## Who is this for

Creators and small businesses who get leads, questions and story replies in their Instagram DMs and lose track of them as the account grows.

## What it does

Every direct message your connected Instagram account receives becomes one row in a Google Sheet: when it arrived, on which channel, who wrote it and what they said. The sheet becomes a searchable log you can share, filter or feed into a CRM.

To map the fields before a real DM arrives, `POST /public/v1/webhooks/{id}/test` sends a sample delivery.

## How it works

1. The Nadia Trigger receives a signed `dm.received` event. It registers its own webhook in Nadia on activation, so nothing has to be configured in the app.
2. A Set node flattens the event into one flat row.
3. The Google Sheets node appends the row to your sheet.

## Setup

1. Create a Nadia credential: API key from Settings -> Developers, host `https://app.usenadia.com/api`.
2. Create a sheet with the columns `date`, `channelId`, `username`, `message`.
3. Add a Google Sheets credential to **Append the row** and pick the spreadsheet and tab.
4. Activate the workflow. n8n must be reachable from the internet over HTTPS.

## Customize

Add the `comment.received` event to log public comments in the same sheet, with an IF node to route them to their own tab.
```

---

## 4. Email captured to Mailchimp

**File** `email-captured-to-mailchimp.json`

**Title** Add emails captured by Nadia Instagram automations to Mailchimp

**Description**

```markdown
![Workflow](https://raw.githubusercontent.com/usenadia/n8n-nodes-nadia/main/workflows/images/email-captured-to-mailchimp.png)

> **Community node.** This template uses `n8n-nodes-nadia`, verified by n8n: it installs on n8n Cloud and on self-hosted n8n 3 with the default settings. Tested with version 0.7.0 on self-hosted n8n 3.0.0 and 3.5.6. In the nodes panel, search for "Nadia" and click Install. [Installation guide](https://usenadia.com/docs/integrations/n8n).

## Who is this for

Creators, coaches and small businesses who give something away on Instagram ("comment GUIDE and I send it to you") and want every address that comes back in their Mailchimp audience, without exporting a CSV every week.

## What it does

In Nadia, an automation answers a comment keyword with a DM, asks the person for their email address and sends the link. Each time an address is recorded, this workflow adds it to your Mailchimp audience and tags it with the keyword the person commented. A tag per keyword means each lead magnet can start its own welcome sequence in Mailchimp. Someone who is already a subscriber is not an error: they simply get the new tag.

## How it works

1. The Nadia Trigger receives a signed `automation.email_captured` delivery. It registers its own webhook when the workflow is activated, nothing has to be set up inside Nadia.
2. A Set node keeps the email (trimmed, lower case), the keyword, the Instagram username and the automation name.
3. An IF node drops a malformed address before it reaches Mailchimp.
4. Mailchimp creates the member with the status `subscribed` and the keyword as a tag.
5. If Mailchimp refuses because the member exists, the error branch adds the keyword tag to the existing member. The same person answering two lead magnets ends up with both tags, never with a duplicate.

## Setup

1. Create a Nadia credential: API key from Settings -> API, host `https://app.usenadia.com/api`.
2. Add your Mailchimp credential to both Mailchimp nodes and pick your audience in **Add subscriber**. The second node reuses it.
3. Activate the workflow. n8n must be reachable from the internet over HTTPS.

## Requirements

A Nadia account with an Instagram, Facebook or Threads channel and an automation that asks for an email address, and a Mailchimp account.

## Limits

If Mailchimp refuses an address for another reason (a contact permanently deleted from the audience, a wrong API key), the tag step fails too and the execution shows as failed in n8n: nothing is lost silently. An unsubscribed contact stays unsubscribed and only gets the tag.

## Customize

For double opt-in, set Status to `pending` in **Add subscriber**: Mailchimp sends its confirmation email first. To use another email tool, replace the two Mailchimp nodes by its node: the fields in **Lead fields** stay the same.
```

---

## 5. Headlines to AI videos

**File** `headlines-to-ai-video.json`

Sent on 2026-12-28 (portal id 26781), under human review. The portal takes no
title and no single description any more: its AI writes both from the JSON, in
fields (overview, steps, setup, requirements, customization, additional info).
Its title cannot be changed there; the fields can, and must be read again: its
draft said the YouTube post is scheduled, it is a draft to approve. The canvas
image went in *Additional info*.

**Title** Turn headlines into multi-scene AI videos for TikTok and Instagram with Veo 3.1

**Description**

```markdown
![Workflow](https://usenadia.com/n8n/headlines-to-ai-video.png)

> **Community node.** This template uses `n8n-nodes-nadia`, verified by n8n: it installs on n8n Cloud and on self-hosted n8n 3 with the default settings. In the nodes panel, search for "Nadia" and click Install. [Installation guide](https://usenadia.com/docs/integrations/n8n). Tested with version 0.9.1 on n8n 3.0.0 and 3.7.6.

## Who is this for

Creators, media and small brands who want regular short videos about their field, and do not want to spend their mornings writing, rendering, captioning and uploading them.

## What it does

Three mornings a week, the workflow picks a headline you have never covered, writes a script, films it scene by scene with Veo 3.1, joins the scenes, burns in the subtitles, and schedules the video on every network you connected, each with its own caption, in the next free slot of that channel (on YouTube, as a draft you approve).

Nothing is filmed on a weak script: a second AI scores it, sends it back with notes, and gives up after three tries. A render costs money, a rewrite almost nothing.

## How it works

1. **Find a subject.** The headlines come from an RSS feed. Everything already in the Log tab of your Google Sheet is skipped.
2. **Write, score, rewrite.** An AI Agent writes the scenes and checks its facts on Wikipedia. A second model scores the script; under 8 out of 10, it goes back with its notes, and the writer changes only what they say.
3. **Write the captions.** One per network you connected, within its length limit.
4. **Film.** Every scene starts at the same time on fal.ai. The loop asks every 20 seconds and stops after 15 minutes.
5. **Cut.** The scenes are joined in order and subtitled, three words at a time.
6. **Schedule.** Nadia fetches the video by its URL, then one node creates a post per channel: Instagram, TikTok, Facebook, LinkedIn, X, Threads, Bluesky, Mastodon, and a draft on YouTube.
7. **Report.** One line per post in the Log tab, and one Telegram message. If any step fails, you get a message that says which one and why.

## YouTube

A YouTube post made through the Nadia node is a draft: nothing goes to YouTube until you approve it in the Nadia app. The Telegram message contains the link to the approval list. The other networks go out at their slot.

## Setup

1. **Google Sheets**: create a file with an empty tab named `Log`. Paste its address in **Your settings**.
2. **fal.ai**: create a Header Auth credential, name `Authorization`, value `Key <your key>`, and pick it in the five HTTP nodes.
3. **OpenAI**: add your credential to **Writer model** and **Fast model**, or swap them for other chat models.
4. **Telegram**: add your bot, and your chat ID in **Your settings**.
5. **Nadia**: API key from Settings -> API, host `https://app.usenadia.com/api`.
6. In **Your settings**, set the feed, niche, audience, tone and language. `tiktokPrivacy` starts on `SELF_ONLY` (only you see the video): choose who sees your TikTok videos, for example `PUBLIC_TO_EVERYONE`.
7. For the first run, set the type of **Schedule in the next free slot** to *Draft* and look at the result in Nadia.

## Requirements

Accounts on Nadia (with at least one connected channel), fal.ai, OpenAI, Google and Telegram.

## Cost per video

About $1.25 on fal.ai with `fal-ai/veo3.1/lite` (3 scenes of 8 seconds in 720p with sound), about $3.60 with `fal-ai/veo3.1/fast`, plus a few cents of OpenAI. Prices read on fal.ai in December 2026.

## Good to know

- One post takes one slot: a video sent to six channels fills six slots of your calendar. Add posting times in Nadia if you have many channels, or run the workflow less often.
- The videos are labelled as made with AI: TikTok and X have a setting for it, the caption says it elsewhere (`aiNotice` in **Your settings**).
- The default feed is NASA's image of the day. Use any feed whose terms allow it, starting with your own blog.

## Customize

Change the number of scenes (2 or more), the video model, the minimum score, the networks or the Nadia workspace in **Your settings**. Swap Telegram for Slack or email in the two message nodes.
```
