import curses
import unittest
from unittest.mock import Mock, patch

import review


class PrivateReview(unittest.TestCase):
    def test_full_width_wrapping(self):
        self.assertEqual(list(review.wrap('A建物101', 5)), ['A建物', '101'])

    def test_resize_and_enter_do_not_close(self):
        screen = Mock()
        screen.getmaxyx.side_effect = [(2, 9), (5, 20), (6, 24), (24, 80)]
        screen.getch.side_effect = [curses.KEY_RESIZE, 10, curses.KEY_DOWN, ord('q')]
        with patch.object(review.sys, 'argv', ['review', 'home', 'trip1']), \
                patch.object(review, 'profile', return_value={'address': '架空町' * 20}):
            review.review(screen)
        self.assertEqual(screen.getch.call_count, 4)
        screen.addstr.assert_any_call(1, 0, 'home')
        screen.clear.assert_called_once()
