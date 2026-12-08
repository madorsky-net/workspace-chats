"""Copy Workspace Chats organizer state between publisher IDs in a closed VS Code profile."""
import argparse
import json
from pathlib import Path
import sqlite3

OLD = "local-workspace-tools.workspace-chats"
NEW = "madorsky-net.workspace-chats"
KEYS = ("workspaceChats.organizer.v1", "workspaceChats.lastViewedChat")


def migrate(database, apply=False):
    mode = "rw" if apply else "ro"
    connection = sqlite3.connect(f"{database.resolve().as_uri()}?mode={mode}", uri=True)
    try:
        connection.execute("BEGIN IMMEDIATE" if apply else "BEGIN")
        rows = dict(connection.execute(
            "SELECT key, value FROM ItemTable WHERE key IN (?, ?)", (OLD, NEW)
        ))
        if OLD not in rows:
            return "no legacy state"
        legacy = json.loads(rows[OLD])
        current = json.loads(rows.get(NEW, "{}"))
        missing = {k: legacy[k] for k in KEYS if k in legacy and k not in current}
        # Before the publisher change, section sync defaulted to enabled.
        if "workspaceChats.organizer.v1" in missing:
            missing["workspaceChats.organizer.v1"].setdefault("sectionSync", True)
        if not missing:
            return "nothing to copy"
        if apply:
            current.update(missing)
            connection.execute("INSERT OR REPLACE INTO ItemTable(key, value) VALUES (?, ?)",
                               (NEW, json.dumps(current, ensure_ascii=False)))
            connection.commit()
        return "copied" if apply else "ready"
    finally:
        connection.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workspace_storage", type=Path, help="VS Code User/workspaceStorage directory")
    parser.add_argument("--apply", action="store_true", help="copy missing keys after closing VS Code")
    args = parser.parse_args()
    if not args.workspace_storage.is_dir():
        parser.error("workspaceStorage directory does not exist")
    for db in sorted(args.workspace_storage.glob("*/state.vscdb")):
        result = migrate(db, args.apply)
        if result != "no legacy state":
            print(db.parent.name, result)

