# Workspace Chats

Maintain this extension in the private `madorsky-net/workspace-chats` repository. Start each requested change on a branch from current `main`. Open a pull request, run the relevant checks, then merge the verified change into `main`.

Include the version, what changed, how to use it, and the test results in the PR description. Embed screenshots made with the packaged extension and disposable chats for visual changes. Keep real chat content, account details, credentials, local Codex databases and VS Code profiles out of the repository.

Maintain a single, cumulative `CHANGELOG.md`. In each feature, fix or release-tooling PR, add a short entry under **Unreleased** with the user-visible effect, local version when relevant, and PR number. Group related changes and keep previous entries. At publication, verify the actual Marketplace version, channel and Sydney date, then record them above those entries. A documentation-only change recording a publication needs no entry of its own. Keep private links, personal details and real chat data out of public release notes. Verify the changelog in the VSIX and through its public Marketplace asset.

Maintain the feature screenshots in README.md as the interface changes. Capture the packaged UI in an isolated VS Code profile with invented chat titles, messages, projects, account identities, and usage figures. Inspect each image before committing it, including surrounding UI, tooltips and path text. Save the approved PNG under docs/screenshots/v<version>/, embed it beside the relevant feature in the README with descriptive alt text, and embed the same image in the PR description. Replace superseded README examples. Check that every linked screenshot resolves in the repository and packaged README.

Give every image in the README, other documentation and pull request descriptions its own visible caption. Directly below the image, leave one blank line and write the entire caption in bold as `**Figure: What the figure shows.**`. Keep descriptive alt text on the image itself. The opening README screenshot should show the expanded Archived group with at least one invented chat.

Review bundled code, dependencies and data access, and test the VSIX in an isolated VS Code profile before installing. Preserve the published extension ID and workspace storage keys when updating user-visible names.
