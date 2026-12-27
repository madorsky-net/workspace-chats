# Workspace Chats

Follow every PR you open or update until checks finish on its latest revision. Investigate failed jobs immediately, fix the cause and watch the replacement run. Rerun only confirmed transient failures. Before merging, confirm the approved SHA still matches the PR head and all applicable checks passed. After merging, watch the push run for the exact merge SHA through completion, including preview publication. Report the run links and publication outcome. If a merge breaks main, start the issue and repair PR promptly, keep the same owner approval process and flag any blocker immediately. Follow [the release checklist](docs/releases.md#following-a-change-through-ci).

Maintain this extension in `madorsky-net/workspace-chats`. Start each requested change on a branch from current `main`. Open a pull request and run the relevant checks. Give the owner the PR link, all screenshots of the changed interface, and the test results before merging. Wait for the owner to explicitly approve the current revision on GitHub or in chat. If the change is revised after approval, show the update and obtain approval again before merging.

Start each PR description with the [PR template](.github/pull_request_template.md), including when using the CLI. Under **Summary**, write a bold one-sentence overview and fill in **What changes**, **Why**, **Risk**, and **Before merging**. Include the version, how to use the change, and actual test results where applicable. Place screenshots made with the packaged extension and disposable chats below the summary for visual changes. Keep real chat content, account details, credentials, local Codex databases and VS Code profiles out of the repository.

Maintain a single, cumulative `CHANGELOG.md`. In each feature, fix or release-tooling PR, add a short entry under **Unreleased** with the user-visible effect, local version when relevant, and PR number. Group related changes and keep previous entries. At publication, verify the actual Marketplace version, channel and Sydney date, then record them above those entries. A documentation-only change recording a publication needs no entry of its own. Keep private links, personal details and real chat data out of public release notes. Verify the changelog in the VSIX and through its public Marketplace asset.

Maintain the feature screenshots in README.md as the interface changes. Capture the packaged UI in an isolated VS Code profile with invented chat titles, messages, projects, account identities, and usage figures. Inspect each image before committing it, including surrounding UI, tooltips and path text. Save the approved PNG under docs/screenshots/v<version>/, embed it beside the relevant feature in the README with descriptive alt text, and embed the same image in the PR description. Replace superseded README examples. Check that every linked screenshot resolves in the repository and packaged README.

Give every image in the README, other documentation and pull request descriptions its own visible caption. Directly below the image, leave one blank line and write the entire caption in bold as `**Figure: What the figure shows.**`. Keep descriptive alt text on the image itself. The opening README screenshot should show the expanded Archived group with at least one invented chat.

## Versioning

Follow semantic versioning in `package.json`. Before opening a PR, compare its effect on users with the last stable release and choose the level:

| Level | When |
| --- | --- |
| Major | A breaking change: users must act, or lose something they rely on. Examples are a removed or renamed setting or command, saved data that is dropped or that users must migrate by hand, and ending support for a VS Code, Codex or Claude Code version. |
| Minor | A new feature, or a changed default or existing behavior that needs no action from users. |
| Patch | Fixes, wording, documentation and tooling. |

- If a change could break something and you are unsure, choose the higher level.
- While the version is 0.x, a breaking change raises the minor. Ask the owner whether to move to 1.0.0 instead.
- One bump covers every PR until the next stable release, unless a later PR needs a higher level. Reset the lower numbers to 0 when you raise a higher one.
- State the level and the reason in the PR under **What changes**. For a breaking change, also start its changelog entry with **Breaking:** and say what users need to do, and describe the upgrade path under **Risk**.
- The release workflow replaces the patch number when it publishes. See the [release guide](docs/releases.md).

## GitHub issue and pull request titles

Start every new or proposed issue and PR title with exactly one emoji from this list, then one space and the title. Apply the same convention when asked to change a title.

| Emoji | Main outcome |
| --- | --- |
| ✨ | Features, UI and UX |
| 🐛 | Bug fixes |
| 🏗️ | Architecture, refactoring and general discovery |
| 🚀 | CI/CD, releases and deployments |
| 🧱 | Infrastructure, networking, environments and configuration |
| 🔒️ | Security, authentication, permissions and secrets |
| 🔊 | Logging and observability |
| 🧑‍💻 | Developer tooling |
| 💬 | User-facing wording and renames |
| 📝 | Documentation |
| 📈 | Progress, planning and sprints |

Choose by subject. For example, an SSO investigation uses 🔒️ and a networking spike uses 🧱. Use 🚀 for both pipeline setup and a release cutover. If several categories fit, choose the main outcome. If none fits closely, use the closest and briefly explain the choice outside the title. When normalizing an existing title, preserve its wording and replace any unsupported leading emoji. Apply this only to issues and PRs you create or are asked to retitle.

Review bundled code, dependencies and data access, and test the VSIX in an isolated VS Code profile before installing. Preserve the published extension ID and workspace storage keys when updating user-visible names.
