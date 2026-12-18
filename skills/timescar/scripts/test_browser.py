from pathlib import Path
import os
import tempfile
import unittest
from unittest.mock import patch, Mock
from find import backend, lookup
from headless import agent_session


class BrowserTests(unittest.TestCase):
    @patch.dict(os.environ, {}, clear=True)
    def test_backend_priority(self):
        with tempfile.TemporaryDirectory() as d, patch('find.CONFIG', Path(d)):
            self.assertEqual(backend(None), 'agent-browser')
            (Path(d) / 'browser').write_text('ardia\n')
            self.assertEqual(backend(None), 'ardia')
            (Path(d) / 'browser').write_text('agent-browser\n')
            self.assertEqual(backend(None), 'agent-browser')
            os.environ['TIMESCAR_BROWSER'] = 'ardia'
            self.assertEqual(backend(None), 'ardia')
            self.assertEqual(backend('agent-browser'), 'agent-browser')
            with self.assertRaises(ValueError):
                backend('unknown')

    def test_requires_opt_in(self):
        with tempfile.TemporaryDirectory() as d, patch('headless.CONFIG', Path(d)):
            with self.assertRaises(ValueError), agent_session():
                self.fail('No credentials configured')

    def test_agent_reader(self):
        browser = Mock()
        rows = [dict(code='ZZ99', cars=[dict(name='test', mask='1111')])]
        browser.side_effect = [{}, {'result':rows}]
        self.assertEqual(lookup('ZZ99', {}, browser), rows)
        browser.assert_any_call('open', 'https://share.timescar.jp/view/station/stationMap.jsp?scd=ZZ99')

    def simulate_session(self, initial, final):
        modes = []
        submissions = []
        with tempfile.TemporaryDirectory() as folder:
            config = Path(folder)
            (config / 'auto-login').touch()
            root = config / 'timescar-browser'
            root.mkdir(mode=0o700)
            if initial:
                (root / 'state.json.enc').write_bytes(b'test')
            def fake(env, *args, source=None):
                headed = env.get('AGENT_BROWSER_HEADED') == 'true'
                if args[0] == 'eval':
                    if 'navigator.userAgent' in source:
                        modes.append(headed)
                        return {'result': ['You are adequately sandboxed.', 'Chrome']}
                    if 'dummy' in source:
                        submissions.append(headed)
                        return {'result': 'submitted'}
                    return {'result': (final if submissions else 'login') if headed else initial}
                if args[:2] == ('state', 'save'):
                    Path(args[2] + '.enc').write_bytes(b'test')
                return {}

            with patch.dict(os.environ, {'XDG_RUNTIME_DIR': folder}), patch('headless.CONFIG', config), \
                    patch('headless.command', side_effect=fake), patch('session.time.sleep'), \
                    patch('session.credentials', return_value=['dummy']), patch('headless.resource.setrlimit'), \
                    patch('headless.os.umask'):
                if final == 'failed':
                    for _ in range(2):
                        with self.assertRaises(ValueError), agent_session():
                            self.fail('Sign-in should have stopped')
                else:
                    with agent_session():
                        self.assertTrue((root / 'state.json.enc').exists())
            return modes, submissions

    def test_restore_without_password(self):
        self.assertEqual(self.simulate_session('signed-in', None), ([False], []))

    def test_cold_login_uses_regular_chrome(self):
        self.assertEqual(self.simulate_session(None, 'signed-in'), ([True], [True]))

    def test_expired_session_switches_before_password(self):
        self.assertEqual(self.simulate_session('login', 'signed-in'), ([False, True], [True]))

    def test_failure_blocks_next_submission(self):
        self.assertEqual(self.simulate_session(None, 'failed')[1], [True])
