"""Read Times Car availability from Ardia. All times are Japan local time."""
import argparse
import datetime as dt
import json
from pathlib import Path
import re
import subprocess
import sys
from zoneinfo import ZoneInfo
from session import ensure_session

JST = ZoneInfo('Asia/Tokyo')
AREAS = Path.home() / '.config/timescarshare/areas.json'


def window(start, stop):
    base = start.replace(minute=0)
    if start.minute % 15 or stop.minute % 15 or not start < stop <= base + dt.timedelta(hours=12):
        raise ValueError('Use quarter hours within 12 hours of the starting hour.')
    return dict(day=start.date().isoformat(), hour=start.hour, first=start.minute // 15,
                end=int((stop - base).total_seconds() // 900))


def lookup(code, times):
    if not re.fullmatch('[A-Z0-9]{4}', code):
        raise ValueError('Invalid station code')
    script = 'const request = ' + json.dumps(dict(code=code, **times)) + ';\n'
    script += Path(__file__).with_name('timetable.js').read_text()
    result = subprocess.run(['ardia', 'browse', '--json', 'script', '--close', '-e', script],
                            capture_output=True, text=True, timeout=90)
    if result.returncode:
        raise ValueError('Ardia could not read the station map. Check browser access and sign-in.')
    data = json.loads(result.stdout)['data']['value']
    if isinstance(data, str):
        data = json.loads(data)
    if isinstance(data, dict):
        raise ValueError(data.get('error', 'Unexpected browser response'))
    if not data or not any(s['code'] == code and s['cars'] for s in data):
        raise ValueError('Station missing from timetable')
    return data


def matches(cars, start, total, minimum):
    for car in cars:
        mask = car['mask']
        if len(mask) != total or not re.fullmatch('[01]+', mask):
            raise ValueError('Incomplete timetable')
        periods = []
        for run in re.finditer('1+', mask):
            if len(run[0]) >= minimum:
                bounds = [start + dt.timedelta(minutes=15 * i) for i in run.span()]
                periods.append('–'.join(t.strftime('%H:%M') for t in bounds))
        if periods:
            yield car['name'] + (' ' + ', '.join(periods) if minimum < total else '')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('start', help='YYYY-MM-DDTHH:MM')
    parser.add_argument('end', help='YYYY-MM-DDTHH:MM')
    parser.add_argument('places', nargs='+', help='Local area names or station codes')
    parser.add_argument('--minutes', type=int, help='Minimum continuous rental within the window')
    args = parser.parse_args()
    start, stop = [dt.datetime.strptime(x, '%Y-%m-%dT%H:%M').replace(tzinfo=JST)
                   for x in (args.start, args.end)]
    times = window(start, stop)
    total = times['end'] - times['first']
    if args.minutes is not None and (args.minutes % 15 or not 0 < args.minutes <= total * 15):
        parser.error('Use a positive multiple of 15 minutes within the search window')
    minimum = args.minutes // 15 if args.minutes else total
    if start < dt.datetime.now(JST):
        raise ValueError('Start is in the past in Japan')
    areas = json.loads(AREAS.read_text()) if AREAS.exists() else {}
    codes = [code for name in args.places for code in areas.get(name, [name])]
    if not codes or any(not re.fullmatch("[A-Z0-9]{4}", code) for code in codes):
        raise ValueError("Unknown place or invalid station code")
    ensure_session()
    found = {}
    for code in codes:
        if code not in found:
            for station in lookup(code, times):
                if station['cars']:
                    found.setdefault(station['code'], station)
    if not found:
        raise ValueError('No timetable available')
    for code, station in found.items():
        cars = station['cars']
        free = list(matches(cars, start, total, minimum))
        print(code, station['name'], f'{len(free)}/{len(cars)}', *free, sep=' | ')


if __name__ == '__main__':
    try:
        main()
    except (ValueError, KeyError, TypeError, OSError, subprocess.TimeoutExpired) as error:
        sys.exit(f'Availability unknown. {error}')
