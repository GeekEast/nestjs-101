---
name: screenplay
description: Record, edit and verify a CareFlow product demonstration with Agent Screenplay for a new or updated pull request. Use for visible changes after the private Preview smoke test.
---

Read `docs/runbooks/pr-demos.md` first. Claude Code owns this demo through
publication and playback. For build-only work without a visible outcome,
explain the skip and leave out the Demo section.

1. Verify the current full PR head, running images and private HTTPS origin
   as documented. Use the real Preview and synthetic data only.
2. Call `screenplay_guide` for the installed scenario syntax. The requested
   default is silent, with English captions. Use browser mode only. Never
   record desktop content, login, another environment or real patient data.
3. Use absolute paths inside a new ignored `.local/` directory. Sign in off
   camera. Reference temporary browser storage by path only. Do not put
   credentials, cookies or tokens in scenarios, tool arguments or output.
4. Rehearse with `screenplay_check`. It performs real writes. Prepare a
   separate synthetic record for `screenplay_record` when needed. Set
   `noVoice: true` and leave voice and audio sources out of the scenario.
5. Review the storyboard and watch the full export. Use `screenplay_render`
   with `noVoice: true` for editorial changes. Re-record changed actions.
6. Recheck the head and rollout. Follow the runbook's `mp4` path for
   `demo.mp4`. Verify public sharing authorization, preserve the live PR
   body and test signed-out playback. Remove temporary sessions and media.

If blocked, report the stage and retain earlier evidence with its original
SHA. Do not silently switch tools or hand the task to Codex.
