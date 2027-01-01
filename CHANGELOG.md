# Changelog

## 0.9.3

- **Create Post** starts from the channel's post defaults, set in Nadia (Settings
  → Post defaults): a channel setting left empty in the node is no longer sent,
  so the default applies. A setting the channel has a default for is no longer
  mandatory and starts out of the list; add it to send another value for this
  post.
- The Trigger offers *DM Sent* (`dm.sent`) and *DM Deleted* (`dm.deleted`).
- Both nodes come up when you search the nodes panel for a network (Instagram,
  TikTok, LinkedIn…), *social media*, *schedule post* or *direct message*, not
  only for *Nadia*.
- New icon: Nadia the octopus.

## 0.9.2

- With *On Error* set to continue, `error` gives the reason Nadia answered after
  n8n's own text (« Bad request - please check your parameters: … »), which used
  to come alone.

## 0.9.1

- On a YouTube channel, **Create Post** creates a draft that you approve in the
  Nadia app, whether its type is Schedule or Now: the operation and its **Type**
  field say so, and the output gives the link to the approval list. The node has
  no operation to approve. The rule is Nadia's own: it applies to earlier
  versions of the node too. Other networks do not change.
- That draft is all the node does on YouTube: its statistics and its comments
  are only available in the Nadia app, and a video that is online is deleted
  there. **Get Analytics**, **Get Comments**, **Reply to Comment** and **Delete
  Post** say so, and the Trigger gets no YouTube comment.

## 0.9.0

- **Get Comments**, **Reply to Comment**, **Get Conversation** and **Send
  Message**.
- The Trigger offers *Post Waiting* (`post.account_waiting`).
