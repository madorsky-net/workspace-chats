# Developing Workspace Chats

## Local builds and existing installations

To install a development build from the repository root, use Python 3 and the VS Code CLI. You can also choose **Extensions: Install from VSIX…** in the Command Palette.

```sh
python tools/package.py workspace-chats.vsix
code --install-extension workspace-chats.vsix
```

To give a build its own version, pass `--version`. The version must be above every version on the Marketplace, pre-releases included. Otherwise VS Code replaces the build with the Marketplace one on the next restart. `package.py` checks this and stops with a message. Pass `--allow-older-version` to build a lower version anyway, for example to test a downgrade.

If you used `local-workspace-tools.workspace-chats`, the new publisher ID gives the organizer its own workspace storage. Native Codex conversations stay in Codex. To retain your organizer, close VS Code and run the commands below from the source checkout before opening the new build. The first command previews affected workspaces. The second copies missing organizer and last-viewed-chat entries and preserves existing destination values. For a portable or custom user-data directory, supply its own `User/workspaceStorage` path. Disable the old extension when switching so only one sidebar registers the commands.

```powershell
python tools/migrate_local_install.py "$env:APPDATA/Code/User/workspaceStorage"
python tools/migrate_local_install.py "$env:APPDATA/Code/User/workspaceStorage" --apply
```

## Contributing

Use the extension’s Marketplace **Q & A** tab for support. Report bugs with your VS Code and provider extension versions, steps to reproduce, and what you expected to see. Use invented titles, accounts and workspace names in examples and screenshots.

Branch from `main`. When fixing a bug, add a check that reproduces it through the same action a user takes. Describe the change and the checks you ran in the pull request. For a visible change, include a screenshot of the packaged extension with a disposable workspace. Give the image descriptive alt text and a bold **Figure:** caption. The repository’s AGENTS.md describes the screenshot workflow.

To try an open PR before merging, ask Codex to `Use $preview-workspace-chats-pr for PR #<number>`. The [Windows preview skill](https://github.com/madorsky-net/workspace-chats/tree/main/.agents/skills/preview-workspace-chats-pr) opens the packaged build in an isolated VS Code window with sample chats. New previews show Explorer on the left and Workspace Chats on the right, with the center editor available for chats.

![Disposable PR preview with Explorer on the left and sample chats on the right](docs/screenshots/v0.20.16/preview-layout.png)

**Figure: The preview opens Workspace Chats in the Secondary Side Bar so you can keep the project and chat list visible while testing.**

### Running the tests

**Fast checks.** From the repository root, use Node.js with `node:sqlite` support. These checks cover sidebar logic using synthetic data and a stubbed VS Code API. On Windows they also take a real file lock and verify that a second process can identify its owner.

```sh
node --test tests/unit.cjs tests/writer.cjs
```

**Packaged integration tests on Windows.** Install VS Code and the official OpenAI Codex extension (`openai.chatgpt`). Make sure PowerShell can find `code.cmd`, Node.js and Python 3. From the repository root run:

```powershell
.\tests\run-workspace.ps1
```

The runner performs the fast checks, builds the VSIX, verifies its contents and installs it in a fresh VS Code profile. It creates two project folders and a separate Codex home with invented conversations. It launches real VS Code with the packaged extension and the official Codex app server. The suite exercises editor tabs, model defaults, group assignments, archive and restore. For lock handling, a second Codex process holds a chat that has never been opened in the test window. The title test sends a synthetic prompt to a loopback model endpoint that holds the reply open. It checks that the preview stays unsaved and that an external title replaces it without changing the editor or adding an emoji to the saved name. Usage examples use fixture values.

**Orchestrator.** The packaged test starts the local service, checks access controls and sample histories for both providers, then asks the service to open a closed workspace. A separate VS Code host verifies the selected Codex tab. CI uses Chrome on the latest editor for each operating system. To include the browser click locally, run `npm ci --prefix tests/browser --ignore-scripts` and set `$env:WORKSPACE_CHATS_BROWSER_TEST = '1'` before running the packaged test.

**Publisher migration.** Run `./tests/run-workspace.ps1 -MigrationOnly` to exercise the old and new publisher IDs in a disposable profile. Pass `-PackagePath <candidate.vsix>` to verify a release artifact. The test reopens the migrated group and renames its original native section. Contributors can also use the `test-workspace-chats-migration` skill.

**Checking the result.** A successful run exits with code zero and prints `"passed": true`. The path printed as **Disposable workspace and test receipt** contains `host-result.json`, including the VS Code and Codex versions, completed checks and any failure. The tested VSIX is one directory above it. Runs default to the system temporary directory. Use `-OutputDirectory` to retain artifacts elsewhere or `-Node` and `-Python` to select executables.

Add logic checks to `tests/unit.cjs`, Windows lock checks to `tests/writer.cjs`, and packaged workflows to `tests/host.cjs`. The host suite drives extension commands and sidebar actions. For visual changes, also try the rendered controls in the disposable workspace and capture the result. Keep local profiles and test receipts out of the pull request.

### Optional live naming test on Windows

With Node 24, desktop VS Code and both official providers signed in, run `.\tests\run-live.ps1 -Live`. Add `-Grouped` to start Codex from a group. Each run uses your provider quota and adds one real chat per provider to history. CI uses the self-contained suite above.

The runner installs the VSIX in a fresh profile, creates an empty project and drives the official editors through a local debugging port. It accepts Claude’s folder prompt only for that project. It checks completed turns, native titles, rendered icons, Codex tab reuse and grouping. Keep the generated profile and results private.
