# Releasing Workspace Chats

The Marketplace ID is `madorsky-net.workspace-chats`. Both channels use this ID. In VS Code, choose **Switch to Pre-Release Version** on the extension page to follow previews. Choose **Switch to Release Version** to return to stable.

| Trigger | Result |
| --- | --- |
| Draft pull request | Skip build and compatibility jobs until marked ready. |
| Ready pull request targeting `main` | Build the proposed merge and test its VSIX, including the legacy publisher migration. |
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

## Rolling VS Code compatibility

Each CI build uses the [stable release index](https://update.code.visualstudio.com/api/releases/stable) and the UTC Last-Modified dates of the Windows x64 archives as one calendar for all platforms. The window begins at midnight UTC two calendar months before the build, inclusive. If that month is shorter, use its last day. A recent patch does not bring earlier expired patches back into the window.

| Stage | Windows x64 | macOS Apple silicon | Linux x64 | Example jobs |
| --- | --- | --- | --- | ---: |
| Draft PR, including new pushes | Skip | Skip | Skip | 0 |
| Ready PR, including marking a draft ready | Latest eligible patch of every minor | Latest eligible release only | Same as macOS | 8 + 1 + 1 = 10 |
| Preview or manual check | Same as ready PR | Same as ready PR | Same as ready PR | 10 |
| Stable release | Every eligible release | Latest eligible release only | Every eligible release | 13 + 1 + 13 = 27 |

On 28 December 2026 UTC the window starts on 28 October. The minimum is 1.144.1. The eight Windows preview versions are 1.144.1, 1.145.3, 1.146.0, 1.147.0, 1.148.0, 1.149.1, 1.150.0 and 1.151.1. macOS and Linux each run 1.151.1. A stable release tests all eight versions plus 1.145.0, 1.145.1, 1.145.2, 1.149.0 and 1.151.0 on Windows and Linux. macOS runs 1.151.1. One day earlier 1.144.0 still qualified, giving 29 stable jobs. Counts change as the window moves.

Hosted Apple silicon runners can run out of capacity. A missed allocation can turn an entire workflow red even when the next attempt passes. The Ubuntu Mac gate uses GitHub Actions’ own token to dispatch each attempt on `ci/mac-worker-v1`. Individual attempts appear under the bot and worker commit in Actions. Follow the job links in the parent gate summary. The parent alone can publish. Waiting consumes standard Ubuntu runner minutes.

Each attempt downloads the parent run’s marketplace-vsix artifact and runs the same composite test action as Windows and Linux. The gate checks the dispatch ID, bot actor, pinned worker revision, parent, attempt and job result. Only the hosted allocation error with no runner assigned and zero steps allows another attempt. Delays are 30, 60 and 120 seconds plus queue time. Four confirmed misses allow a PR or preview to proceed with a warning. Stable and manual check runs require a Mac pass. Actual test failures, cancellation and missing evidence block release.

The worker uses the registered marketplace.yml workflow path on its own branch. The dispatch-only file is mirrored in [tools/mac-worker.yml](../tools/mac-worker.yml). It has read access to repository contents and artifacts. To change the bootstrap, prepare a new versioned worker branch with that file as .github/workflows/marketplace.yml, update its branch and SHA in tools/mac-capacity.cjs, review the mirror and test the parent before retiring the old ref. Keep the worker ref separate from main and PR heads. A fork with a read-only token cannot dispatch and fails closed. Do not rerun a published release to clear a failed worker.

Run `node tools/editor-versions.cjs` to inspect both lists. Use `--preview` or `--stable` for expanded jobs. The [compatibility skill](../.agents/skills/update-workspace-chats-compatibility/SKILL.md) uses `--write-minimum` to refresh the source manifest snapshot for local builds. The selector starts archive lookups at the last reviewed minimum and drops it once it expires. CI computes the minimum and jobs once per build and packages that minimum into the VSIX. The exact minimum runs in the stable matrix even if a newer patch represents that minor in previews. Missing release data stops the build.

Pull request runs queue independently of publication. GitHub hosts Windows x64, Ubuntu x64 and macOS 15 Apple silicon runners. Each job installs the same VSIX in disposable VS Code profiles and tests the official Codex extension, workspace behavior and publisher migration. Windows also runs writer-lock tests and its latest editor runs the 65-second startup check. Publishing requires Windows, Linux and the Mac gate to pass. The publishing job downloads the tested artifact and uses Marketplace Trusted Publishing. Stable releases record the source SHA in a Git tag.

For an assisted release, use `$release-workspace-chats summarize changes since the last stable release` or `$release-workspace-chats publish stable through PR #123`. For local development, keep using branches and PRs and run `tests/run-workspace.ps1`. Marketplace publishing is independent of installing a local candidate.

[Microsoft's extension publishing guide](https://code.visualstudio.com/api/working-with-extensions/publishing-extension)

