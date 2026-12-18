"""Optional local pass integration for the Times Car CLI on Linux."""
import fcntl
import json
import os
from pathlib import Path
import re
import resource
import secrets
import subprocess
import sys
import time

CONFIG = Path.home() / '.config/timescarshare'
MEMBER = 'https://share.timescar.jp/view/member/mypage.jsp'
MANUAL = 'Sign in interactively in Ardia at ' + MEMBER + ' and run the search again.'


def credentials():
    result = subprocess.run(['/usr/bin/gpg', '--no-options', '--batch', '--pinentry-mode',
                             'error', '--quiet', '--decrypt',
                             str(Path.home() / '.password-store/timescar.gpg')],
                            stdin=subprocess.DEVNULL, capture_output=True, timeout=15)
    if result.returncode:
        raise ValueError('Cannot unlock the local timescar pass entry. ' + MANUAL)
    try:
        entry = result.stdout.decode()
    except UnicodeDecodeError:
        raise ValueError('Invalid timescar pass entry.') from None
    password, _, member = entry.partition('\nmember: ')
    member = re.sub(r'[ -]', '', member.strip())
    if not re.fullmatch('[0-9]{10}', member) or not password or '\n' in password:
        raise ValueError('Invalid timescar pass entry.')
    return [member[:4], member[4:], password]


def authenticate(evaluate, pending):
    state = evaluate()
    if state == 'signed-in':
        pending.unlink(missing_ok=True)
        return 'Reused Times Car session.'
    if state != 'login' or pending.exists():
        raise ValueError(MANUAL)
    values = credentials()
    pending.touch(mode=0o600, exist_ok=False)
    # Never repeat a submission, even after a timeout or navigation error.
    try:
        evaluate(values)
    except (ValueError, subprocess.TimeoutExpired):
        pass
    for delay in (3, 3, 5):
        time.sleep(delay)
        if evaluate() == 'signed-in':
            pending.unlink()
            return 'Signed in to Times Car.'
    raise ValueError('Automatic sign-in paused. ' + MANUAL)


def ensure_session():
    if not (CONFIG / 'auto-login').is_file():
        return
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    session = 'timescar-' + secrets.token_hex(6)
    script = Path(__file__).with_name('sign_in.js').read_text()
    env = {k: v for k, v in os.environ.items()
           if not k.startswith(('ARDIA_', 'AGENT_BROWSER_', 'DEBUG'))}

    def browser(*args, source=None):
        cmd = ['ardia', 'browse', '--session', session, '--pin-tab', '--json', *args]
        result = subprocess.run(cmd, input=source, capture_output=True, text=True,
                                timeout=45, env=env)
        if result.returncode:
            raise ValueError('Ardia could not verify the member page. ' + MANUAL)
        return json.loads(result.stdout)['data']

    def evaluate(values=None):
        source = script.replace('null // credentials', json.dumps(values))
        return browser('eval', '--isolated', '--stdin', source=source)['result']

    with (CONFIG / 'auth.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            browser('tab', 'new', MEMBER)
            time.sleep(1)
            print(authenticate(evaluate, CONFIG / 'login-pending'), file=sys.stderr)
        finally:
            try:
                browser('tab', 'close')
            except (ValueError, subprocess.TimeoutExpired):
                pass
