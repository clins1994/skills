import json
import datetime as dt
import unittest
from unittest.mock import patch
from find import JST, lookup, matches, window


class SearchTests(unittest.TestCase):
    start = dt.datetime(2030, 1, 1, 23, 15, tzinfo=JST)

    def test_flexible_search_requires_continuous_slots(self):
        cars = [dict(name='A', mask='11001111'), dict(name='B', mask='11101110')]
        self.assertEqual(list(matches(cars, self.start, 8, 4)), ['A 00:15–01:15'])
        self.assertEqual(list(matches(cars, self.start, 8, 8)), [])
        self.assertEqual(list(matches([dict(name='C', mask='1111')], self.start, 4, 4)), ['C'])
        with self.assertRaises(ValueError):
            list(matches(cars, self.start, 9, 4))

    def test_cross_midnight(self):
        self.assertEqual(window(self.start, self.start + dt.timedelta(minutes=90)),
                         dict(day='2030-01-01', hour=23, first=1, end=7))

    def test_no_partial_results(self):
        for minutes in (-15, 0, 17, 720):
            with self.assertRaises(ValueError):
                window(self.start, self.start + dt.timedelta(minutes=minutes))

    @patch('find.subprocess.run')
    def test_missing_or_logged_out_is_unknown(self, run):
        run.return_value.returncode = 0
        for body in ['[]', '{"error":"login"}', '[{"code":"ZZ99","cars":[]}]']:
            run.return_value.stdout = json.dumps({'data': {'value': body}})
            with self.assertRaises(ValueError):
                lookup('ZZ99', {})


if __name__ == '__main__':
    unittest.main()
