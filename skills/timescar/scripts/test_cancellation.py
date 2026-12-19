import datetime as dt
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

import booking
import cancellation as cancel


class CancellationTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        config = patch('booking.CONFIG', Path(directory.name))
        config.start()
        self.addCleanup(config.stop)
        self.target = dict(account='test', reservation='new', station='Example',
                           vehicle='A', start='2099-01-01T10:00+09:00',
                           end='2099-01-01T10:15+09:00', fee_yen=0)
        self.click = Mock()

    def submit(self, *, protected=('old',), until='2099-01-01T09:59+09:00', **changes):
        cancel.cancel_once(self.click, approved=self.target,
                           current=dict(self.target, **changes), protected_ids=protected,
                           free_until=dt.datetime.fromisoformat(until))

    def test_identity_and_protected_reservations(self):
        for k in self.target:
            with self.assertRaises(ValueError):
                self.submit(**{k: 'changed'})
        with self.assertRaises(ValueError):
            self.submit(protected=('new',))
        self.click.assert_not_called()

    def test_fees_and_deadline(self):
        for fee in (None, 1, False):
            self.target['fee_yen'] = fee
            with self.assertRaises(ValueError):
                self.submit()
        self.target['fee_yen'] = 0
        for cutoff in ('2000-01-01T12:00+09:00', self.target['start']):
            with self.assertRaises(ValueError):
                self.submit(until=cutoff)
        self.click.assert_not_called()

    def book(self, click):
        terms = dict(account='test', station='Example', vehicle='B',
                     start='2099-01-02T10:00+09:00', end='2099-01-02T10:15+09:00',
                     plan='standard', options='none', price='220 JPY', conditions='none')
        booking.submit_once(click, approved=terms, current=terms.copy(), list_status='clear')

    def test_pending_cancellation_blocks_booking(self):
        for timeout in (False, True):
            with self.subTest(timeout=timeout):
                if timeout:
                    self.click.side_effect = TimeoutError
                    with self.assertRaises(TimeoutError):
                        self.submit()
                else:
                    self.submit()
                attempt = cancel.pending_attempt()
                book_click = Mock()
                with self.assertRaisesRegex(ValueError, 'pending cancellation'):
                    self.book(book_click)
                book_click.assert_not_called()
                cancel.reconciled(attempt)

    def test_pending_booking_blocks_cancellation(self):
        for timeout in (False, True):
            with self.subTest(timeout=timeout):
                if timeout:
                    with self.assertRaises(TimeoutError):
                        self.book(Mock(side_effect=TimeoutError))
                else:
                    self.book(Mock())
                attempt = booking.pending_attempt()
                with self.assertRaisesRegex(ValueError, 'pending booking'):
                    self.submit()
                self.click.assert_not_called()
                booking.reconciled(attempt)

    def test_timeout_and_stale_attempt(self):
        self.click.side_effect = TimeoutError
        with self.assertRaises(TimeoutError):
            self.submit()
        attempt = cancel.pending_attempt()
        with self.assertRaises(ValueError):
            cancel.reconciled('wrong')
        with self.assertRaises(ValueError):
            self.submit()
        self.click.assert_called_once()
        cancel.reconciled(attempt)
