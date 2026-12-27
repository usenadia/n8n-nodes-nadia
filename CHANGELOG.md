# Changelog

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
