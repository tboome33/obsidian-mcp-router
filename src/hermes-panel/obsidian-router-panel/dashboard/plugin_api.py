"""Hands the panel's questions to the router (src/hermes-panel/ask.mjs), and its answers back.

What may be shown or changed is decided there. `panel.json`, beside the plugin,
says which program to start and for which project; it is written by
scripts/hermes-panel.mjs, never here.

It holds two things in memory, and only that:
  - the seal of each reading of what may be changed. The page gets a random name
    for it, so it cannot make up what it saw;
  - the ONE change that waits for the person's yes. `/ask` never makes a change
    that needs one: it answers with the question, for the plugin to show in
    Hermes' own window. `/answer` then makes THAT change, once, within the delay;
    after a no, another question or the delay, there is nothing left to say yes to.

One copy is one project, so it answers the one agent it was put in. Hermes also
offers the main agent's plugins to the others: they would see its project.
"""
import json
import os
import subprocess
import threading
import time
import uuid
from collections import OrderedDict
from pathlib import Path

from fastapi import APIRouter, HTTPException
from hermes_constants import get_hermes_home

router = APIRouter()

# Under the page's own 15 seconds, so that the reason reaches it.
LIMIT_SECONDS = 12

# A little more than the plugin's own window stays open.
YES_SECONDS = 50
READINGS_KEPT = 20

HERE = Path(__file__).resolve().parent.parent

# What node needs to run and to find the person's folder. The rest of this
# process's environment holds keys that are none of the router's business.
PASSED = ("SYSTEMROOT", "WINDIR", "TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE", "HOMEDRIVE", "HOMEPATH",
          # Where the server's memory is asked, once the person allowed that figure.
          "OBSIDIAN_ROUTER_VIEW_AGENT_URL", "OBSIDIAN_ROUTER_VIEW_AGENT_TOKEN_FILE", "OBSIDIAN_ROUTER_VIEW_AGENT_TOKEN")

held = threading.Lock()
seals = OrderedDict()
waiting = {}


def is_mine():
    if (Path(get_hermes_home()) / "plugins" / HERE.name).resolve() != HERE:
        raise HTTPException(403, "This panel was not installed for this agent.")


def put(question: dict):
    try:
        where = json.loads((HERE / "panel.json").read_text(encoding="utf-8"))
        done = subprocess.run(
            [where["node"], where["ask"], "--panel-project", where["project"], "--config", where["config"]],
            input=json.dumps({**question, "until": int((time.time() + LIMIT_SECONDS) * 1000)}).encode("utf-8"), capture_output=True, timeout=LIMIT_SECONDS,
            cwd=os.path.dirname(where["ask"]), env={k: v for k, v in os.environ.items() if k.upper() in PASSED},
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        answer = json.loads(done.stdout.decode("utf-8")) if done.returncode == 0 else None
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
        answer = None
    if not isinstance(answer, dict):
        # Neither a path nor the program's own words: they may name what must not be shown.
        raise HTTPException(502, "The router did not answer.")
    return answer


def as_result(said):
    return {"result": {"structuredContent": said}}


def controls():
    answer = put({"controls": True})
    said, seal = answer.get("said"), answer.get("seal")
    if seal:
        reading = str(uuid.uuid4())
        with held:
            seals[reading] = seal
            while len(seals) > READINGS_KEPT:
                seals.popitem(last=False)
        said["controls"]["reading"] = reading
    return as_result(said)


def ended(status):
    return as_result({"format": 1, "change": {"status": status}})


def change(asked: dict):
    asked = dict(asked)
    reading, language = asked.pop("reading", None), asked.pop("language", None)
    with held:
        # Another request ends the one that waited: one question at a time.
        waiting.clear()
        seal = seals.get(reading) if isinstance(reading, str) else None
    if seal is None:
        return ended("stale")
    sent = {"change": asked, "seal": seal, "language": language}
    answer = put({**sent, "confirmed": False})
    if not isinstance(answer.get("question"), dict):
        return as_result(answer.get("said"))
    operation = str(uuid.uuid4())
    with held:
        waiting.clear()
        waiting[operation] = (sent, time.monotonic() + YES_SECONDS)
    return {"confirm": {"operation": operation, "question": answer["question"]}}


@router.post("/ask")
def ask(body: dict):
    is_mine()
    arguments = body.get("arguments") if isinstance(body.get("arguments"), dict) else {}
    if body.get("tool") == "read_panel_controls":
        return controls()
    if body.get("tool") == "read_panel_conventions":
        return as_result(put({"conventions": True, "vault": arguments.get("vault")}).get("said"))
    if body.get("tool") == "read_panel_excerpt":
        return as_result(put({"excerpt": True, "vault": arguments.get("vault"), "language": arguments.get("language")}).get("said"))
    if body.get("tool") == "read_panel_states":
        return as_result(put({"states": True}).get("said"))
    if body.get("tool") == "change_panel_setting":
        return change(arguments)
    # Rebuilt, so that nothing but a page or a reading can be asked this way.
    return put({"page": True} if body.get("page") is True else {"tool": body.get("tool"), "arguments": arguments})


@router.post("/answer")
def answer(body: dict):
    """The person's answer to the question shown by the plugin; anything but true is a no."""
    is_mine()
    operation = body.get("operation")
    with held:
        sent, until = waiting.pop(operation, (None, 0)) if isinstance(operation, str) else (None, 0)
    if sent is None or time.monotonic() > until:
        return ended("no-answer")
    if body.get("yes") is not True:
        return ended("declined")
    return as_result(put({**sent, "confirmed": True}).get("said"))
