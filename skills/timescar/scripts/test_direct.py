import datetime as dt
import hashlib
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch, MagicMock

import direct
import find
import stations


def grid():
    hours = ''.join(f'<td class="timeline">{(23+i)%24:02d}:00</td>' for i in range(12))
    slots = ''.join(f'<td class="timelinedot {state}"></td>' for state in ['full'] + ['vacant']*47)
    return f"""<h4 class="nomargin4"><a data-scd="ZZ99">North</a></h4>
    <div class="tableoff"><p class="carname"><a data-scd="ZZ99">Small</a>
    <a href="/?sdate=209901012300">details</a></p>
    <table><tr>{hours}</tr><tr>{slots}</tr></table></div>"""


class DirectTests(unittest.TestCase):
    start = dt.datetime(2099, 1, 1, 23, 15, tzinfo=find.JST)
    stop = start + dt.timedelta(hours=2)

    @patch('direct.fetch', return_value=grid())
    def test_json_overnight(self, fetch):
        argv = ['timescar', '2099-01-01T23:15', '2099-01-02T01:15', 'ZZ99', '--http', '--json']
        with patch('sys.argv', argv), patch('sys.stdout', new_callable=io.StringIO) as stdout, \
                patch('find.agent_session') as browser, patch('find.AREAS', Path('/dev/null/nonexistent')):
            find.main()
            browser.assert_not_called()
            fetch.assert_called_once_with(['ZZ99'], self.start.replace(minute=0), self.stop)
            row = json.loads(stdout.getvalue())['stations'][0]
            self.assertEqual(row['checked'], 1)
            self.assertEqual(row['cars'][0]['periods'], [
                dict(start=self.start.isoformat(), end=self.stop.isoformat())])

    def test_reject_invalid_responses(self):
        for page in ('login', grid().replace('ZZ99', 'ZZ98'), grid().replace('2099', '2098'),
                     grid().replace('00:00', '01:00'), grid().replace('full', 'unknown'),
                     grid().replace('timelinedot full', ''), grid()[:-6]):
            with patch('direct.fetch', return_value=page), self.assertRaises(ValueError):
                direct.lookup_http(['ZZ99'], self.start, self.stop)

    def test_cookie_scope(self):
        try:
            from cryptography.hazmat.primitives.ciphers.aead import AESGCM
        except ImportError:
            self.skipTest('Optional HTTP dependency missing')
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            key, state = root / 'key', root / 'state.json.enc'
            key.write_bytes(b'fictional test key')
            cookies = [dict(domain='share.timescar.jp', name='test', value='allowed', expires=-1)]
            for changes in (dict(domain='unrelated.invalid'), dict(path='/other'), dict(expires=1)):
                cookies.append(dict(cookies[0], value='excluded', **changes))
            cipher = AESGCM(hashlib.sha256(key.read_bytes()).digest())
            nonce = bytes(12)
            state.write_bytes(nonce + cipher.encrypt(nonce, json.dumps(dict(cookies=cookies)).encode(), None))
            key.chmod(0o600)
            state.chmod(0o600)
            self.assertEqual(direct.session_header(root), 'test=allowed')
            key.chmod(0o644)
            with self.assertRaises(ValueError):
                direct.session_header(root)
            self.assertIsNone(direct.NoRedirect().redirect_request(None))

    @patch('stations.build_opener')
    def test_pagination(self, build):
        first = '<a href="list.jsp?pageNo=2">'
        second = """<input id="pageNo-hidden" value="2"><input id="naviResultCount-hidden" value="21">
        <tr><a href="detail.jsp?scd=ZZ99" id="stationNm">A &amp; B</a><td id="adr1">East</td></tr>"""
        opener = build.return_value
        responses = [MagicMock(), MagicMock()]
        for response, page in zip(responses, (first, second)):
            response.__enter__.return_value.read.return_value = page.encode()
        opener.open.side_effect = responses
        result = stations.search('East', False, 2)
        self.assertEqual(result, dict(page=2, total=21, stations=[dict(code='ZZ99', name='A & B', address='East')]))
        self.assertTrue(opener.open.call_args.args[0].full_url.endswith('list.jsp?pageNo=2'))
        with self.assertRaises(ValueError):
            stations.parse(second, 3)
        self.assertEqual(stations.parse('<li>検索に該当するステーションがありません。</li>', 1)['total'], 0)
