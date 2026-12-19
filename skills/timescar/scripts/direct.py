"""Read-only timetable requests using existing Agent Browser state."""
import datetime as dt
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import resource
import time
from html.parser import HTMLParser
from http.client import HTTPException
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import Request, HTTPRedirectHandler, build_opener

from session import CONFIG

ORIGIN = 'https://share.timescar.jp'
PATH = '/view/station/teeda.ajax'


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def session_header(root):
    try:
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
        from cryptography.exceptions import InvalidTag
    except ImportError:
        raise ValueError('HTTP mode requires Python cryptography') from None
    key, state = root / 'key', root / 'state.json.enc'
    for path in (root, key, state):
        if path.is_symlink() or path.stat().st_uid != os.getuid() or path.stat().st_mode & 0o077:
            raise ValueError('Unsafe browser state permissions')
    # Agent Browser 0.45.1 cli/src/native/state.rs, decrypt_data.
    cipher = AESGCM(hashlib.sha256(key.read_bytes()).digest())
    raw = state.read_bytes()
    try:
        cookies = json.loads(cipher.decrypt(raw[:12], raw[12:], None))['cookies']
    except InvalidTag:
        raise ValueError('Cannot restore browser session') from None
    pairs = []
    for c in cookies:
        domain = c['domain']
        if domain not in ('share.timescar.jp', '.share.timescar.jp', '.timescar.jp'):
            continue
        path = c.get('path', '/')
        if not (PATH == path or PATH.startswith(path.rstrip('/') + '/')):
            continue
        if c.get('expires', -1) >= 0 and c['expires'] <= time.time():
            continue
        pair = c['name'] + '=' + c['value']
        if not re.fullmatch(r'[!-~]+', pair) or ';' in pair:
            raise ValueError('Unsupported cookie format')
        pairs.append((len(path), pair))
    if not pairs:
        raise ValueError('No current Times Car session')
    return '; '.join(pair for _, pair in sorted(pairs, key=lambda item: -item[0]))


def fetch(codes, start, stop):
    if not (CONFIG / 'auto-login').is_file():
        raise ValueError('HTTP mode requires Agent Browser opt-in')
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    root = Path(os.environ.get('XDG_RUNTIME_DIR') or CONFIG) / 'timescar-browser'
    zeros = ','.join('0' for _ in codes)
    minutes = int((stop - start).total_seconds() // 60)
    fields = dict(component='station_stationMapPage', action='ajaxCreateTimeTable',
                  time=dt.datetime.now(start.tzinfo).strftime('%a %b %d %Y %T GMT%z'),
                  stationCdAjax=','.join(codes), latAjax=zeros, lonAjax=zeros,
                  centerLon=0, centerLat=0, startSearch=start.strftime('%F %T'),
                  dateSpace=start.strftime('%F 00:00:00.0'), hourSpace=start.hour,
                  useHour=minutes // 60, useMinute=minutes % 60,
                  sDate=int(start.timestamp()*1000), eDate=int(stop.timestamp()*1000),
                  mainteCard='false', bookingPeriod=21, tcsStationCdAjax='')
    with (CONFIG / 'auth.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        headers = {'Cookie': session_header(root), 'Origin': ORIGIN,
                   'Referer': ORIGIN + '/view/station/stationMap.jsp'}
        request = Request(ORIGIN + PATH, urlencode(fields).encode(), headers)
        with build_opener(NoRedirect()).open(request, timeout=20) as response:
            return response.read().decode()


class Timetable(HTMLParser):
    """Validate the requested stations, vehicle dates and complete 12-hour grids."""
    def __init__(self, start, stop):
        super().__init__()
        self.start = start
        self.first = start.minute // 15
        self.end = self.first + int((stop - start).total_seconds() // 900)
        self.stations = {}
        self.station = self.car = self.label = None

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        classes = set(a.get('class', '').split())
        if tag == 'h4' and 'nomargin4' in classes:
            self.station = dict(name='', cars=[])
        elif tag == 'div' and classes & {'tableon', 'tableoff'}:
            if not self.station or self.car is not None:
                raise ValueError
            self.car = dict(name='')
            self.hours, self.slots, self.stamp = [], [], None
        elif tag == 'a' and self.station:
            if 'data-scd' in a:
                code = a['data-scd']
                if self.car is None:
                    if code in self.stations or 'code' in self.station:
                        raise ValueError
                    self.stations[code] = self.station
                    self.station['code'] = code
                elif code != self.station['code']:
                    raise ValueError
                self.label = self.car or self.station
            if self.car and 'href' in a:
                self.stamp = parse_qs(urlsplit(a['href']).query).get('sdate')
        elif self.car and tag == 'td':
            if classes & {'timelinedot', 'timelinespace'}:
                states = classes & {'vacant', 'full', 'already', 'impossible', 'accident'}
                if len(states) != 1:
                    raise ValueError
                self.slots.append('1' if 'vacant' in states else '0')
            elif 'timeline' in classes:
                self.label = {'name': ''}
                self.hours.append(self.label)

    def handle_data(self, data):
        if self.label:
            self.label['name'] += data.strip()

    def handle_endtag(self, tag):
        if tag in ('a', 'td'):
            self.label = None
        if tag == 'div' and self.car:
            hours = [f'{(self.start.hour + h) % 24:02d}:00' for h in range(12)]
            if (self.stamp != [self.start.strftime('%Y%m%d%H00')] or not self.car['name']
                    or [h['name'] for h in self.hours] != hours or len(self.slots) != 48):
                raise ValueError
            self.car['mask'] = ''.join(self.slots[self.first:self.end])
            self.station['cars'].append(self.car)
            self.car = None

    def results(self, codes):
        self.close()
        if self.car or any(not self.stations[c]['cars'] for c in codes):
            raise ValueError
        return [self.stations[c] for c in codes]


def lookup_http(codes, start, stop):
    try:
        parser = Timetable(start, stop)
        # The server anchors grids to the hour. Trim partial hours in the parser.
        parser.feed(fetch(codes, start.replace(minute=0), stop))
        return parser.results(codes)
    except (ValueError, KeyError, OSError, TypeError, AttributeError, HTTPException):
        raise ValueError('HTTP session or timetable unavailable. Retry without --http to use the browser.') from None
