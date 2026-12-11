---
name: release-workspace-chats
description: Summarize changes, check a release candidate, or publish a chosen merged revision of madorsky-net/workspace-chats to the VS Code Marketplace stable or preview channel.
---

Use the private GitHub repository `madorsky-net/workspace-chats` and its `marketplace.yml` workflow on `main`. Read `docs/releases.md` from current main for the release contract.

Resolve a requested merged PR to its merge commit, or an explicit revision to its full SHA. Default to current main. Verify that main contains it. A selected release includes its ancestors. If the request describes a single change that has unrelated predecessors, explain precisely what ships.

For the summary, find the preceding successful stable GitHub release and compare its tag to the selected SHA. Check merged PRs and the actual diff. Describe what users can do differently, fixes, compatibility and any migration. For a first release, describe the product, its requirements and the legacy organizer transfer. Keep private paths, accounts, conversation examples and internal links out of user-facing notes. If the requested SHA predates the latest stable, confirm the intended rollback before dispatch.

Before a check or publish, inspect the selected commit for the Marketplace ID, channel-aware packager and package-path test runner. A merge predating release support cannot be published by this workflow. Identify the earliest compatible descendant and obtain the user's choice before substituting it. Automatic previews have a separate switch, `MARKETPLACE_AUTO_PREVIEW`. Enable it when the owner requests ongoing previews.

For a summary-only request, return the notes. For a dry run, dispatch `operation=check`. A request to publish authorizes dispatch for the named channel and revision. If those remain ambiguous, show the summary and resolve them first. Check repository variable `MARKETPLACE_PUBLISHING` before publishing. For first-time setup follow the runbook with the owner. A skipped publish job means only a build took place.

Dispatch `marketplace.yml` with GitHub CLI on ref `main`, passing `operation`, `commit` and stable `notes` as JSON on stdin. Record the returned workflow run URL or identify the matching dispatch by operation, SHA and time. Watch through completion. Track the PR checks and automatic main-branch preview separately from the stable dispatch. Report the failing step and whether each run published; a successful stable dispatch does not clear a failed preview. Check the individual build, publish and stable-notes jobs. Before retrying any uncertain upload, check the run and the public listing for that exact version. Re-run only the failed job when appropriate. A failure to record notes after a successful upload calls for repairing the GitHub release at the same tag and SHA.

Verify the published version and pre-release flag in the public gallery version history and the README's image assets signed out. Report the channel, version, source SHA, release notes, workflow URL and listing. Distinguish Marketplace ingestion delays from a failed upload.

