"""One sandboxed Agent Browser session per search, with encrypted local restore."""
from contextlib import contextmanager
import fcntl
import json
import os
from pathlib import Path
import re
import resource
import secrets
import subprocess
import sys
import tempfile
import time

from session import CONFIG, MEMBER, authenticate


def command(env, *args, source=None):
    result = subprocess.run(['agent-browser', '--json', *args], env=env, input=source,
                            capture_output=True, text=True, timeout=45)
    if result.returncode:
        raise ValueError(f'Agent Browser {args[0]} failed. Check sandbox and browser installation.')
    return json.loads(result.stdout)['data']


@contextmanager
def agent_session():
    if not (CONFIG / 'auto-login').is_file():
        raise ValueError('Headless login requires local opt-in. Use --browser ardia for manual login.')
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    os.umask(0o077)
    root = Path(os.environ.get('XDG_RUNTIME_DIR') or CONFIG) / 'timescar-browser'
    root.mkdir(mode=0o700, exist_ok=True)
    if root.is_symlink() or root.stat().st_uid != os.getuid() or root.stat().st_mode & 0o077:
        raise ValueError('Unsafe browser state directory')
    with (CONFIG / 'auth.lock').open('a') as lock, tempfile.TemporaryDirectory(dir=root) as tmp:
        fcntl.flock(lock, fcntl.LOCK_EX)
        key = root / 'key'
        if not key.exists():
            key.write_text(secrets.token_hex(32))
        if not re.fullmatch('[a-f0-9]{64}', key.read_text()):
            raise ValueError('Invalid local browser state key')
        config = Path(tmp) / 'config.json'
        config.write_text('{}')
        env = {k: v for k, v in os.environ.items() if not k.startswith(('AGENT_BROWSER_', 'DEBUG'))}
        env.update(AGENT_BROWSER_SESSION='timescar-' + secrets.token_hex(6),
                   AGENT_BROWSER_CONFIG=str(config), AGENT_BROWSER_ENCRYPTION_KEY=key.read_text(),
                   AGENT_BROWSER_IDLE_TIMEOUT_MS='120000', TMPDIR=tmp)

        helper = Path('/opt/google/chrome/chrome-sandbox')
        if helper.is_file() and helper.stat().st_uid == 0 and helper.stat().st_mode & 0o4000:
            env['CHROME_DEVEL_SANDBOX'] = str(helper)

        def browser(*args, source=None):
            return command(env, *args, source=source)

        state = root / 'state.json.enc'
        script = Path(__file__).with_name('sign_in.js').read_text()

        def evaluate(values=None):
            if values is not None and not env.get('AGENT_BROWSER_HEADED'):
                raise ValueError('Refusing to submit credentials in headless mode')
            source = script.replace('null // credentials', json.dumps(values))
            return browser('eval', '--stdin', source=source)['result']

        def launch():
            browser('open', 'chrome://sandbox/')
            info = browser('eval', '--stdin', source='[document.body.innerText,navigator.userAgent]')['result']
            if 'You are adequately sandboxed.' not in info[0]:
                raise ValueError('Chrome sandbox not verified')
            return info[1]

        def visit_member():
            browser('open', MEMBER)
            time.sleep(2)

        try:
            if state.exists():
                ua = launch()
                if 'HeadlessChrome/' in ua:
                    browser('close')
                    env['AGENT_BROWSER_USER_AGENT'] = ua.replace('HeadlessChrome/', 'Chrome/')
                    launch()
                browser('open', 'about:blank')
                browser('state', 'load', str(state))
                visit_member()
                status = evaluate()
                if status == 'login':
                    browser('close')
                elif status != 'signed-in':
                    raise ValueError('Could not verify the restored session. No password submitted.')
            else:
                status = 'login'

            if status == 'login':
                # Agent Browser starts a private Xvfb on Linux without a display.
                env.pop('AGENT_BROWSER_USER_AGENT', None)
                env['AGENT_BROWSER_HEADED'] = 'true'
                if 'HeadlessChrome/' in launch():
                    raise ValueError('Regular Chrome is required for login')
                visit_member()
            print(authenticate(evaluate, CONFIG / 'login-pending'), file=sys.stderr)
            browser('state', 'save', str(Path(tmp) / 'state.json'))
            (Path(tmp) / 'state.json.enc').replace(state)
            yield browser
        finally:
            try:
                browser('close')
            except (ValueError, subprocess.TimeoutExpired):
                pass
