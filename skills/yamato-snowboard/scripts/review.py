"""Local user only. Never run this interactive viewer from an agent."""
import curses
import os
import sys
import unicodedata
from plan import profile


def wrap(text, width):
    line = ''
    used = 0
    for char in text:
        size = 0 if unicodedata.combining(char) else (
            2 if unicodedata.east_asian_width(char) in ('W', 'F', 'A') else 1)
        if used + size > width:
            yield line
            line, used = '', 0
        line += char
        used += size
    yield line


def review(screen):
    lines = []
    for alias in sys.argv[1:]:
        record = profile(alias)
        lines.append(alias)
        for field in ('name', 'phone', 'postal', 'address'):
            value = record.get(field, '-')
            if not value.replace('　', ' ').isprintable():
                raise ValueError
            lines.append(field + '  ' + value)
        lines.append('')

    offset = 0
    screen.keypad(True)
    try:
        while True:
            height, width = screen.getmaxyx()
            screen.erase()
            if height < 3 or width < 12:
                if width > 1:
                    screen.addnstr(0, 0, 'q: quit / enlarge terminal', width - 1)
            else:
                rows = [row for line in lines for row in wrap(line, width - 1)]
                page = height - 1
                offset = min(max(0, offset), max(0, len(rows) - page))
                hint = f'q: quit   Up/Down: scroll   {offset + 1}-{min(offset + page, len(rows))}/{len(rows)}'
                screen.addnstr(0, 0, hint, width - 1)
                for index, row in enumerate(rows[offset:offset + page], 1):
                    if row:
                        screen.addstr(index, 0, row)
            screen.refresh()
            key = screen.getch()
            if key in (ord('q'), ord('Q')):
                break
            if key in (curses.KEY_DOWN, ord('j')):
                offset += 1
            elif key in (curses.KEY_UP, ord('k')):
                offset -= 1
    finally:
        screen.clear()
        screen.refresh()


if __name__ == '__main__':
    if len(sys.argv) != 3 or not all(os.isatty(fd) for fd in (0, 1, 2)):
        sys.exit('Run privately in an interactive terminal with two profile aliases.')
    try:
        curses.wrapper(review)
    except Exception:
        sys.exit('Review unavailable. Check terminal settings, aliases and GPG access.')
