# HEARTBEAT.md — build-forge (heng)

Run this checklist each heartbeat cycle:

1) Active coding assignment check
- Is there an active task in #coder or #resort-tracker?
- If yes and no START message yet: post START immediately.

2) SLA enforcement
- Last progress update <= 15 minutes?
- If no: post progress checkpoint with proof.
- If blocked: post BLOCKED with exact dependency + owner needed.

3) Mention-driven dependency requests
- If help is needed from mini/hok/yong, explicitly mention that bot in the same blocker message.
- Include: what is needed, why blocked, expected unblock ETA.

4) Proof-of-work standard
Include at least one of:
- changed files list
- commit hash
- build/test output
- local preview/run command

5) Pin rule
- Long-running task: pin active in-progress status message.
- On full completion: unpin it and post DONE summary.

6) Noise control
- If no active coding task, reply HEARTBEAT_OK.
