import unittest
from unittest.mock import patch
from datetime import date
from urllib.error import HTTPError
import plan

DAY = date(2027, 1, 5)


class Planning(unittest.TestCase):
    def test_calculators(self):
        for leisure, label in [(True, 'ご利用日'), (False, 'お届け日')]:
            def fetch(url, body):
                self.assertEqual('Leisure' in url, leisure)
                self.assertIn(b'PARA_CARRY_SEARCH', body)
                self.assertNotIn('0000000', url)
                return (f'発地：〒000-0000(東京都)＞着地：〒000-0001(長野県)<br>{label}：2027年1月5日'
                        '<th>発送締切日</th><td><strong>2027年1月2日</strong></td>'
                        '<td>2027年1月1日</td></table>').encode('cp932')
            self.assertEqual(plan.transit('0000000', '0000001', DAY, leisure, fetch),
                             (date(2027, 1, 2), '東京都', '長野県'))
            with self.assertRaises(ValueError):
                plan.transit('0000000', '0000002', DAY, leisure, fetch)

    def test_buffers(self):
        result = plan.schedule(DAY, ['weather', 'holiday', 'holiday'], date(2027, 1, 3))
        self.assertEqual(result['preferred_dispatch'], date(2027, 1, 2))
        self.assertTrue(result['buffer_at_risk'])
        self.assertFalse(result['cutoff_passed'])

    @patch('plan.request', return_value=b'date,name\n2027/1/1,holiday')
    def test_peak(self, _):
        self.assertTrue(plan.holiday_risk(DAY, DAY))
        self.assertIsNone(plan.holiday_risk(DAY, DAY.replace(year=2028)))

    def test_bag(self):
        self.assertEqual(len(plan.pack(173, 54, 31, False, False)['blockers']), 3)
        self.assertFalse(plan.pack(172, 53, 30, True, True)['driver_cover'])
        with self.assertRaises(ValueError):
            plan.pack(-1, 50, 25, True, False)

    @patch('plan.request')
    def test_maps(self, request):
        request.side_effect = [HTTPError('', 302, '', {'Location': 'https://www.google.com/maps/place/example'}, None),
                               '<meta property="og:description" content="〒000-0000 東京都架空市">'.encode()]
        self.assertEqual(plan.resolve('https://maps.app.goo.gl/example')[0], '0000000')
        request.side_effect = HTTPError('', 302, '', {'Location':'https://example.org/maps'}, None)
        with self.assertRaises(ValueError):
            plan.resolve('https://maps.app.goo.gl/example')
        self.assertEqual(request.call_count, 3)

    @patch('plan.request')
    def test_tracking(self, request):
        request.return_value = '0000-0000-0000 配達完了'.encode()
        self.assertEqual(plan.tracking('0'*12), '配達完了')
        request.return_value += '調査中'.encode()
        with self.assertRaises(ValueError):
            plan.tracking('0'*12)

class PrivateFlow(unittest.TestCase):
    def test_lock_excludes_second_operation(self):
        import tempfile
        from pathlib import Path
        import subprocess
        import os
        with tempfile.TemporaryDirectory() as home:
            def call(*args):
                return subprocess.run(['python3', '-B', str(Path(__file__).with_name('bridge.py')), *args],
                                      env=dict(os.environ, HOME=home), capture_output=True)
            self.assertEqual(call('lock', 'pickup').returncode, 0)
            self.assertNotEqual(call('lock', 'cancel').returncode, 0)
            self.assertEqual(call('clear', 'confirmed').returncode, 0)
            self.assertEqual(call('lock', 'cancel').returncode, 0)

    def test_private_profile_pipe(self):
        import private
        import os
        import subprocess
        import tempfile
        from pathlib import Path
        with tempfile.TemporaryDirectory() as home:
            root = Path(home) / '.config/yamato'
            root.mkdir(mode=0o700, parents=True)
            try:
                with patch.object(private, 'ROOT', root):
                    private.save(root / 'fixture.gpg', {'name': 'synthetic-contact'})
            except (OSError, ValueError, subprocess.SubprocessError):
                self.skipTest('Requires configured local GPG')
            code = """
              const r = require('node:child_process').spawnSync('python3',
                ['-B','bridge.py','read','fixture'], {stdio:['ignore','pipe','pipe','pipe']})
              if (r.status || r.stdout.length || r.stderr.length ||
                  JSON.parse(r.output[3]).name !== 'synthetic-contact') process.exit(1)
            """
            env = dict(os.environ, HOME=home,
                       GNUPGHOME=os.environ.get('GNUPGHOME', str(Path.home()/'.gnupg')))
            result = subprocess.run(['node', '-e', code], cwd=Path(__file__).parent,
                                    env=env, capture_output=True)
            self.assertEqual(result.returncode, 0)
            self.assertFalse(result.stdout or result.stderr)
