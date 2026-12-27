# Releasing Workspace Chats

The Marketplace ID is `madorsky-net.workspace-chats`. Both channels use this ID. In VS Code, choose **Switch to Pre-Release Version** on the extension page to follow previews. Choose **Switch to Release Version** to return to stable.

| Trigger | Result |
| --- | --- |
| Pull request targeting `main`, once ready for review | Build the proposed merge and test its VSIX, including the legacy publisher migration. Drafts skip every job until marked ready. |
| Push to `main`, including a merged PR | Build and test the merged revision. Publish a preview when both publishing and automatic previews are enabled. |
| Actions → Workspace Chats release → Run workflow → `check` | Build and test the selected merged SHA and save its installable VSIX. |
| Run workflow → `stable`, full merged SHA and release notes | Publish that revision as stable and create its GitHub release. |
| Run workflow → `preview` | Publish a selected merged revision as a preview. |

Run manual operations from `main`. Leaving the SHA blank selects main as it stood when the run started. Selecting a merge commit releases everything through that merge. Later commits stay out. Marketplace requires a unique numeric version for each upload. Both channels use the source major and minor plus the workflow run number as the patch. A stable promotion of the same source therefore receives a fresh version. Stable users receive stable releases. Preview users can receive a newer stable version until the next preview.

The run number also counts pull request checks, so patch numbers skip and do not restart after a minor bump. Choose the major and minor in `package.json` by the [versioning rules](../AGENTS.md#versioning). The first feature PR after a stable release raises the minor. Fixes keep it.

## Following a change through CI

1. Use `gh pr checks <number> --watch` after each push. Verify the PR head SHA again before merging. Wait for checks to appear if GitHub has just received the push.
2. After merge, read `mergeCommit.oid` with `gh pr view <number> --json mergeCommit`. Find the matching run with `gh run list --workflow marketplace.yml --event push --branch main --commit <sha>`. Wait for that run even when another PR lands soon afterwards.
3. Run `gh run watch <run-id> --exit-status`. Check build, every editor and the publish job individually. Report whether the preview published, failed or was skipped and link the run. Track any separately requested stable workflow and its release notes independently.
4. For a failure, inspect `gh run view <run-id> --log-failed` immediately. Fix reproducible failures on the PR or open a follow-up issue and repair PR for merged code. Keep the failing assertion and add regression coverage. Check publication status before retrying a transient service error. Avoid replaying a superseded release. Follow the replacement through CI and report any unresolved blocker.

## First release

The root [changelog](../CHANGELOG.md) keeps one history across both channels. Packaging labels the pending entries with the build’s Marketplace version, channel and Sydney date. The VSIX carries those notes in its native Changelog asset. After a successful upload, record that heading in the source changelog and start a fresh **Unreleased** section. Check the published changelog alongside the README images.

1. In the Marketplace publisher dashboard for `madorsky-net`, add a Trusted Publishing policy for GitHub owner `madorsky-net`, repository `workspace-chats`, workflow `marketplace.yml` and an empty environment field. For a private repository, run the first publisher token exchange within 48 hours.
2. When ready to go public, set the GitHub Actions repository variable `MARKETPLACE_PUBLISHING` to `enabled` and run the chosen release. Until then, merges build and test the candidate. Leave the variable unset for package-only preparation.
3. To send a preview on every merge, also set `MARKETPLACE_AUTO_PREVIEW=enabled`. Manual preview and stable releases only require the publishing variable.
4. Check the public listing and selected channel in a signed-out session. From the published revision, run `python tools/verify_listing_images.py <marketplace-version>` once the overview shows that version. It fetches the rendered image links anonymously and compares every PNG with its source. The repository can remain private.

For the first release, include the [legacy organizer migration](../README.md#local-builds-and-existing-installations) in the notes. Select a commit that already contains the new publisher ID, channel-aware packaging and package-path test runner.

The build job produces one VSIX and discovers stable Windows x64 versions from Microsoft’s update service. The matrix always includes the declared minimum and latest stable editor, plus every patch in a minor line whose Windows archive was updated in the past two calendar months. A failed lookup stops publication. The job log prints the exact version list. Each Windows x64 compatibility job downloads that artifact and runs the unit, writer-lock, packaged integration and publisher-migration checks against its selected VS Code version. Publication requires all versions to pass. The publishing job downloads the same artifact and exchanges its GitHub identity for a short-lived Marketplace credential. Stable releases record the source SHA in a Git tag. The Actions artifact is available for preview inspection and installation.

For an assisted release, use `$release-workspace-chats summarize changes since the last stable release` or `$release-workspace-chats publish stable through PR #123`. For local development, keep using branches and PRs and run `tests/run-workspace.ps1`. Marketplace publishing is independent of installing a local candidate.

[Microsoft's extension publishing guide](https://code.visualstudio.com/api/working-with-extensions/publishing-extension)

