"""Read Times Car availability from the station map. All times are Japan local time."""
import argparse
import datetime as dt
import json
from pathlib import Path
import re
import os
from contextlib import nullcontext
import subprocess
import sys
from zoneinfo import ZoneInfo
from session import CONFIG, ensure_session
from headless import agent_session

JST = ZoneInfo('Asia/Tokyo')
AREAS = Path.home() / '.config/timescarshare/areas.json'


def window(start, stop):
    base = start.replace(minute=0)
    if start.minute % 15 or stop.minute % 15 or not start < stop <= base + dt.timedelta(hours=12):
        raise ValueError('Use quarter hours within 12 hours of the starting hour.')
    return dict(day=start.date().isoformat(), hour=start.hour, first=start.minute // 15,
                end=int((stop - base).total_seconds() // 900))


def lookup(code, times, browser=None):
    if not re.fullmatch('[A-Z0-9]{4}', code):
        raise ValueError('Invalid station code')
    params = dict(**times, origin='https://share.timescar.jp', path='/view/station/stationMap.jsp')
    url = params['origin'] + params['path'] + '?scd=' + code
    reader = Path(__file__).with_name('timetable.js').read_text()
    if browser:
        browser('open', url)
        data = browser('eval', '--stdin', source=f'({reader})({json.dumps(params)})')['result']
    else:
        script = (f'return await withTab({json.dumps(url)}, async p => '
                  f'JSON.stringify(await p.evaluate({reader}, {json.dumps(params)})))')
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


def available(cars, start, total, minimum):
    for car in cars:
        mask = car['mask']
        if len(mask) != total or not re.fullmatch('[01]+', mask):
            raise ValueError('Incomplete timetable')
        periods = []
        for run in re.finditer('1+', mask):
            if len(run[0]) >= minimum:
                bounds = [start + dt.timedelta(minutes=15 * i) for i in run.span()]
                periods.append(dict(start=bounds[0].isoformat(), end=bounds[1].isoformat()))
        if periods:
            yield dict(name=car['name'], periods=periods)


def matches(cars, start, total, minimum):
    for car in available(cars, start, total, minimum):
        times = ', '.join(p['start'][11:16] + '–' + p['end'][11:16] for p in car['periods'])
        yield car['name'] + (' ' + times if minimum < total else '')


def backend(option):
    selected = option or os.getenv('TIMESCAR_BROWSER')
    if not selected:
        path = CONFIG / 'browser'
        selected = path.read_text().strip() if path.exists() else 'agent-browser'
    if selected not in ('agent-browser', 'ardia'):
        raise ValueError('Choose agent-browser or ardia')
    return selected


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('start', help='YYYY-MM-DDTHH:MM')
    parser.add_argument('end', help='YYYY-MM-DDTHH:MM')
    parser.add_argument('places', nargs='+', help='Local area names or station codes')
    parser.add_argument('--minutes', type=int, help='Minimum continuous rental within the window')
    parser.add_argument('--json', action='store_true')
    transport = parser.add_mutually_exclusive_group()
    transport.add_argument('--http', action='store_true', help='Use existing encrypted Agent Browser session only')
    transport.add_argument('--browser', choices=['agent-browser', 'ardia'])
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
    args.browser = 'http' if args.http else backend(args.browser)
    if args.browser == 'agent-browser' and (CONFIG / 'user-service').exists():
        if not os.environ.get('TIMESCAR_IN_SERVICE'):
            # Use an ephemeral user unit only on machines that explicitly request it.
            cmd = ['systemd-run', '--user', '--quiet', '--collect', '--wait', '--pipe',
                   '-p', 'RuntimeMaxSec=300', '-p', 'LimitCORE=0', '-p', 'UMask=0077',
                   '--setenv=TIMESCAR_IN_SERVICE=1', '--setenv=PATH=' + os.environ['PATH']]
            cmd += [sys.executable, '-B', str(Path(__file__).resolve()), args.start, args.end,
                    *codes, '--browser', 'agent-browser']
            if args.json:
                cmd.append('--json')
            if args.minutes:
                cmd += ['--minutes', str(args.minutes)]
            sys.exit(subprocess.run(cmd).returncode)
    if args.browser == 'ardia':
        ensure_session()
    found = {}
    if args.http:
        from direct import lookup_http
        found = {s['code']: s for s in lookup_http(list(dict.fromkeys(codes)), start, stop)}
    else:
        with agent_session() if args.browser == 'agent-browser' else nullcontext() as browser:
            for code in codes:
                if code not in found:
                    for station in lookup(code, times, browser):
                        if station['cars']:
                            found.setdefault(station['code'], station)
    if not found:
        raise ValueError('No timetable available')
    if args.json:
        stations = [dict(code=s['code'], name=s['name'], checked=len(s['cars']),
                         cars=list(available(s['cars'], start, total, minimum))) for s in found.values()]
        print(json.dumps(dict(start=start.isoformat(), end=stop.isoformat(), minimum_minutes=minimum*15,
                              stations=stations), ensure_ascii=False))
        return
    for code, station in found.items():
        cars = station['cars']
        free = list(matches(cars, start, total, minimum))
        print(code, station['name'], f'{len(free)}/{len(cars)}', *free, sep=' | ')


if __name__ == '__main__':
    try:
        main()
    except subprocess.TimeoutExpired:
        sys.exit('Availability unknown. Browser timed out.')
    except (ValueError, KeyError, TypeError, OSError) as error:
        sys.exit(f'Availability unknown. {error}')
