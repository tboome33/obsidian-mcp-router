"""Hands one question of the panel to the router (src/hermes-panel/ask.mjs), and its answer back.

It decides nothing: `ask.mjs` holds the closed list of questions, and the panel
server what may be shown. `panel.json`, beside the plugin, says which program to
start and for which project; it is written by scripts/hermes-panel.mjs, never here.

One copy is one project, so it answers the one agent it was put in. Hermes also
offers the main agent's plugins to the others: they would see its project.
"""
import json
import os
import subprocess
from pathlib import Path

from fastapi import APIRouter, HTTPException
from hermes_constants import get_hermes_home

router = APIRouter()

# Under the page's own 15 seconds, so that the reason reaches it.
LIMIT_SECONDS = 12

HERE = Path(__file__).resolve().parent.parent

# What node needs to run and to find the person's folder. The rest of this
# process's environment holds keys that are none of the router's business.
PASSED = ("SYSTEMROOT", "WINDIR", "TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE", "HOMEDRIVE", "HOMEPATH")


@router.post("/ask")
def ask(body: dict):
    if (Path(get_hermes_home()) / "plugins" / HERE.name).resolve() != HERE:
        raise HTTPException(403, "This panel was not installed for this agent.")
    try:
        where = json.loads((HERE / "panel.json").read_text(encoding="utf-8"))
        done = subprocess.run(
            [where["node"], where["ask"], "--panel-project", where["project"], "--config", where["config"]],
            input=json.dumps(body).encode("utf-8"), capture_output=True, timeout=LIMIT_SECONDS,
            cwd=os.path.dirname(where["ask"]), env={k: v for k, v in os.environ.items() if k.upper() in PASSED},
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        answer = json.loads(done.stdout.decode("utf-8")) if done.returncode == 0 else None
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
        answer = None
    if not isinstance(answer, dict):
        # Neither a path nor the program's own words: they may name what must not be shown.
        raise HTTPException(502, "The router did not answer.")
    return answer
