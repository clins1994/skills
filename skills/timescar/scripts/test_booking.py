import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import booking


class BookingTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        config = patch.object(booking, 'CONFIG', self.root)
        config.start()
        self.addCleanup(config.stop)

    approved = dict(account='member …1234', station='ZZ01', vehicle='A', start='2032-01-03 09:00 JST',
                    end='2032-01-03 13:00 JST', plan='standard', options='none',
                    price='2000 JPY', conditions='none shown')

    def submit(self, click, status='clear', **changes):
        return booking.submit_once(click, approved=self.approved,
                                   current=dict(self.approved, **changes), list_status=status)

    def test_changes_require_new_approval(self):
        click = Mock()
        for field in self.approved:
            with self.subTest(field=field), self.assertRaises(ValueError):
                self.submit(click, **{field: 'changed'})
        with self.assertRaises(ValueError):
            booking.submit_once(click, approved=None, current=self.approved, list_status='clear')
        click.assert_not_called()
        self.assertFalse((self.root / 'booking-pending').exists())

    def test_missing_account_blocks_even_matching_forms(self):
        click = Mock()
        terms = self.approved.copy()
        del terms['account']
        with self.assertRaises(ValueError):
            booking.submit_once(click, approved=terms, current=terms.copy(), list_status='clear')
        click.assert_not_called()

    def test_unverified_list_or_conflict_stops_submission(self):
        click = Mock()
        for status in ('waitlist-only-view', 'unknown', 'overlap', 'existing'):
            with self.assertRaises(ValueError):
                self.submit(click, status)
        click.assert_not_called()

    def test_timeout_cannot_be_retried(self):
        click = Mock(side_effect=TimeoutError)
        with self.assertRaises(TimeoutError):
            self.submit(click)
        with self.assertRaises(ValueError):
            self.submit(click)
        click.assert_called_once()

    def test_keep_guard_until_list_verified(self):
        click = Mock(return_value='completion')
        self.assertEqual(self.submit(click), 'completion')
        marker = self.root / 'booking-pending'
        attempt = booking.pending_attempt()
        self.assertTrue(attempt)
        self.assertEqual(marker.stat().st_mode & 0o777, 0o600)
        with self.assertRaises(ValueError):
            self.submit(click)
        booking.reconciled(attempt)
        self.assertFalse(marker.exists())

    def test_late_verification_cannot_clear_new_attempt(self):
        self.submit(Mock())
        first = booking.pending_attempt()
        delayed = booking.pending_attempt()
        booking.reconciled(first)
        with self.assertRaises(TimeoutError):
            self.submit(Mock(side_effect=TimeoutError))
        second = booking.pending_attempt()
        with self.assertRaises(ValueError):
            booking.reconciled(delayed)
        self.assertEqual(booking.pending_attempt(), second)
        with self.assertRaises(ValueError):
            self.submit(Mock())

    def test_empty_marker_fails_closed(self):
        marker = self.root / 'booking-pending'
        marker.touch()
        with self.assertRaises(ValueError):
            booking.pending_attempt()
        with self.assertRaises(ValueError):
            booking.reconciled('')
        self.assertTrue(marker.exists())

    def test_blocks_concurrent_attempt(self):
        other = Mock()
        def click():
            with self.assertRaises(ValueError):
                self.submit(other)
        self.submit(click)
        other.assert_not_called()

    def test_insecure_config_stops_before_click(self):
        self.root.chmod(0o755)
        click = Mock()
        with self.assertRaises(ValueError):
            self.submit(click)
        click.assert_not_called()
