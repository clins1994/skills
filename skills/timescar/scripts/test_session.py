import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from session import authenticate


class SignInTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.pending = Path(folder.name) / 'pending'
        reader = patch('session.credentials', return_value=['dummy'])
        self.read = reader.start()
        self.addCleanup(reader.stop)
        delay = patch('session.time.sleep')
        delay.start()
        self.addCleanup(delay.stop)

    def test_no_opt_in_skips_browser_and_credentials(self):
        from session import ensure_session
        with patch('session.CONFIG', self.pending.parent), patch('session.subprocess.run') as run:
            ensure_session()
            run.assert_not_called()
        self.read.assert_not_called()

    def test_session_reuse_clears_pause_without_credentials(self):
        self.pending.touch()
        authenticate(Mock(return_value='signed-in'), self.pending)
        self.read.assert_not_called()
        self.assertFalse(self.pending.exists())

    def test_unexpected_page_never_reads_credentials(self):
        with self.assertRaises(ValueError):
            authenticate(Mock(return_value='unknown'), self.pending)
        self.read.assert_not_called()

    def test_one_submission_and_reuse(self):
        browser = Mock(side_effect=['login', 'submitted', 'signed-in'])
        authenticate(browser, self.pending)
        self.read.assert_called_once()
        self.assertFalse(self.pending.exists())

    def test_unconfirmed_submission_blocks_next_run(self):
        browser = Mock(return_value='login')
        for _ in range(2):
            with self.assertRaises(ValueError):
                authenticate(browser, self.pending)
        self.read.assert_called_once()
        self.assertEqual(sum(bool(c.args) for c in browser.call_args_list), 1)
        self.assertTrue(self.pending.exists())
