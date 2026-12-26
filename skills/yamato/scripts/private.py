"""Private Yamato profiles. Only ciphertext is persisted by this module."""
import argparse
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import tempfile
import unicodedata

ROOT = Path.home() / ".config/yamato"
FIELDS = ("name", "postal", "address", "phone")
OPTIONAL_FIELDS = ("kana", "email")


def crypt(data, decrypt=False):
    cmd = ["gpg", "--batch", "--no-tty", "--pinentry-mode", "error"]
    if decrypt:
        cmd += ["--decrypt"]
    else:
        key = (Path.home() / ".password-store/.gpg-id").read_text().strip()
        if not re.fullmatch("[A-Fa-f0-9]{40}|[A-Fa-f0-9]{64}", key):
            raise ValueError("key")
        cmd += ["--encrypt", "--recipient", key]
    return subprocess.run(cmd, input=data, capture_output=True, check=True, timeout=20).stdout


def location(alias):
    if not re.fullmatch("[a-z][a-z0-9_-]{0,31}", alias):
        raise ValueError("alias")
    ROOT.mkdir(mode=0o700, parents=True, exist_ok=True)
    info = ROOT.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise ValueError("directory")
    return ROOT / (alias + ".gpg")


def save(path, data, replace=False):
    plain = json.dumps(data, ensure_ascii=False).encode()
    encrypted = crypt(plain)
    if crypt(encrypted, True) != plain:
        raise ValueError("verification")
    with tempfile.NamedTemporaryFile(dir=ROOT, delete=False) as f:
        temp = Path(f.name)
        try:
            f.write(encrypted)
            f.flush()
            os.fsync(f.fileno())
            if replace:
                os.replace(temp, path)
            else:
                os.link(temp, path)
        finally:
            temp.unlink(missing_ok=True)


def read(path):
    if path.is_symlink() or not path.is_file():
        raise ValueError("profile")
    return json.loads(crypt(path.read_bytes(), True))


def value(field, filename):
    with open(filename, encoding="utf-8") as f:
        s = f.read(1025).rstrip("\r\n").strip()
    if not s or len(s) > 512 or not s.replace("　", " ").isprintable():
        raise ValueError(field)
    if field in ("postal", "phone"):
        s = re.sub(r"[ ()-]", "", unicodedata.normalize("NFKC", s))
        if field == "phone" and s.startswith("+81"):
            s = "0" + s[3:]
        if not re.fullmatch("[0-9]{7}" if field == "postal" else "0[0-9]{9,10}", s):
            raise ValueError(field)
    if field == "kana":
        s = unicodedata.normalize("NFKC", s).strip()
        if len(s) > 60 or not re.fullmatch("[ァ-ヶー・ ]+", s) or len(s.split()) != 2:
            raise ValueError(field)
    if field == "email":
        s = s.strip()
        if len(s) > 100 or not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", s):
            raise ValueError(field)
    return s


def register(commands):
    commands.add_parser("forget-draft", help="Delete the encrypted waybill draft")
    p = commands.add_parser("profile", help="Manage encrypted contacts without printing them")
    p.add_argument("action", choices=["status", "save", "update", "forget"])
    p.add_argument("alias")
    for field in FIELDS + OPTIONAL_FIELDS:
        p.add_argument("--" + field + "-file")
    p = commands.add_parser("waybill", help="Create an encrypted offline draft")
    p.add_argument("sender")
    p.add_argument("recipient")
    p.add_argument("delivery", type=str)
    p.add_argument("--item", required=True)
    p.add_argument("--sender-contact", action="store_true")


def run(args):
    if args.command == "forget-draft":
        location("home")
        (ROOT / "draft.json.gpg").unlink(missing_ok=True)
        print("Draft removed")
        return
    if args.command == "waybill":
        from datetime import date
        day = date.fromisoformat(args.delivery)
        sender = read(location(args.sender))
        recipient = read(location(args.recipient))
        if args.sender_contact:
            recipient["phone"] = sender["phone"]
        if not all(p.get(k) for p in (sender, recipient) for k in FIELDS):
            raise ValueError("missing")
        def label(p):
            return f"〒{p['postal']} {p['address']} {p['name']} 様 TEL {p['phone']}"
        save(ROOT / "draft.json.gpg", {"ご依頼主": label(sender), "お届け先": label(recipient),
             "品名": args.item, "お届け希望日": day.isoformat()}, replace=True)
        print("Encrypted draft replaced. No booking. Sender contact override:", args.sender_contact)
        return
    path = location(args.alias)
    if args.action == "forget":
        path.unlink()
        print("Profile removed. Any encrypted draft remains separate.")
        return
    if args.action == "status" and not path.exists():
        print("No profile")
        return
    profile = {} if args.action == "save" else read(path)
    if args.action != "status":
        updates = {}
        for k in FIELDS + OPTIONAL_FIELDS:
            filename = getattr(args, k + "_file")
            if filename:
                try:
                    updates[k] = value(k, filename)
                except (OSError, ValueError):
                    print("Check private field:", k)
                    return 1
        if not updates:
            raise ValueError("empty")
        profile.update(updates)
        save(path, profile, args.action == "update")
    print("Encrypted profile. Missing fields:", ", ".join(k for k in FIELDS if not profile.get(k)) or "none")
    optional_missing = [k for k in OPTIONAL_FIELDS if not profile.get(k)]
    if optional_missing:
        print("Optional live-booking fields missing:", ", ".join(optional_missing))
