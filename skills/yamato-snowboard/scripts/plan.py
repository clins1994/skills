"""Private data stays in memory or in Yamato's GPG store."""
import argparse
from datetime import date, timedelta, datetime
from html import unescape
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from urllib.parse import urlsplit, urljoin, urlencode, unquote
from urllib.request import build_opener, HTTPRedirectHandler
from zoneinfo import ZoneInfo

CORE = Path(os.environ.get("YAMATO_SCRIPTS", Path(__file__).resolve().parents[2] / "yamato/scripts"))
sys.path.insert(0, str(CORE))


def profile(alias):
    import private
    return private.read(private.location(alias))


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def request(url, data=None):
    with build_opener(NoRedirect).open(url, data, timeout=15) as response:
        return response.read(4000000)


def plain(html):
    return re.sub(r'\s+', '', unescape(re.sub('<[^>]+>', '', html)))


def cutoff(html, start, end, target, leisure):
    label = 'ご利用日' if leisure else 'お届け日'
    query = re.search(r'発地：〒([0-9-]+)\(([^)]+)\)＞着地：〒([0-9-]+)\(([^)]+)\)'
                      + label + r'：(\d+)年(\d+)月(\d+)日', plain(html))
    if not query or [query[i].replace('-', '') for i in (1, 3)] != [start, end] or (
            date(*map(int, query.groups()[4:])) != target):
        raise ValueError
    table = html.split('発送締切日</th>', 1)[1].split('</table>', 1)[0]
    cell = re.search(r'<td\b[^>]*>(.*?)</td>', table, re.S)
    match = re.fullmatch(r'(\d+)年(\d+)月(\d+)日', plain(cell[1]))
    day = date(*map(int, match.groups()))
    if day > target:
        raise ValueError
    return day, query[2], query[4]


def transit(start, end, target, leisure, fetch=request):
    path, code = ('LeisureTakkyubin', 'LT') if leisure else ('Takkyubin', 'TK')
    data = dict(ACTID='J_RK'+code+'JS0010', PARA_STA=start, PARA_END=end,
                PARA_YEAR=target.year, PARA_MONTH=target.month, PARA_DAY=target.day,
                PARA_SEARCH_KBN='PARA_CARRY_SEARCH')
    data.update({'BTN_EXEC_SLEVEL.x': 10, 'BTN_EXEC_SLEVEL.y': 10})
    html = fetch('https://date.kuronekoyamato.co.jp/date/'+path,
                 urlencode(data).encode()).decode('cp932', 'replace')
    return cutoff(html, start, end, target, leisure)


def quote(a, b, own):
    # Pass only validated public prefectures to the shared fare command.
    if not all(re.fullmatch('[一-龥々]{2,3}[都道府県]', s) for s in (a, b)):
        raise ValueError
    cmd = [sys.executable, '-B', str(CORE/'yamato'), 'quote', a, b, 'snowboard']
    if own:
        cmd.append('--own-cover')
    result = subprocess.run(cmd, capture_output=True, check=True, timeout=35)
    value = json.loads(result.stdout)
    return {k: int(value[k]) for k in ('size', 'cash_yen', 'cover_yen', 'total_yen')}


def holiday_risk(day, target):
    url = 'https://www8.cao.go.jp/chosei/shukujitsu/syukujitsu.csv'
    rows = request(url).decode('cp932').splitlines()[1:]
    holidays = {datetime.strptime(row.split(',')[0], '%Y/%m/%d').date()
                for row in rows if row.strip()}
    if not holidays or max(holidays).year < target.year:
        return None
    for offset in range(-3, (target - day).days + 1):
        current = day + timedelta(days=offset)
        if current in holidays or (current.month == 12 and current.day >= 28) or (
                current.month == 1 and current.day <= 4):
            return True
    return False


def schedule(day, risks, today):
    margin = 1 + len(set(risks))
    preferred = day - timedelta(days=margin)
    return dict(dispatch_by=day, preferred_dispatch=preferred, buffer_days=margin,
                cutoff_passed=day < today, buffer_at_risk=preferred < today)


def pack(length, width, weight, enclosed, own):
    if not all(0 < n < 1000 for n in (length, width, weight)):
        raise ValueError
    issues = []
    if not enclosed:
        issues.append('dedicated closed bag required')
    if weight > 30:
        issues.append('over weight limit')
    if length > 172 or width > 53:
        issues.append('outside cover inner dimensions')
    return dict(blockers=issues, check_thickness_and_closure=True,
                driver_cover=not own)


class Metadata(HTMLParser):
    address = ''

    def handle_starttag(self, tag, attrs):
        data = dict(attrs)
        if tag == 'meta' and data.get('property') == 'og:description':
            self.address = data.get('content', '')


def resolve(url):
    from urllib.error import HTTPError
    for _ in range(6):
        u = urlsplit(url)
        allowed = {'www.google.com', 'maps.google.com', 'www.google.co.jp',
                   'maps.google.co.jp', 'maps.app.goo.gl', 'goo.gl'}
        if u.scheme != 'https' or u.netloc not in allowed or (
                u.netloc.startswith(('www.', 'goo.')) and not u.path.startswith('/maps')):
            raise ValueError
        try:
            page = request(url)
        except HTTPError as e:
            if e.code not in (301, 302, 303, 307, 308):
                raise
            url = urljoin(url, e.headers['Location'])
            continue
        meta = Metadata()
        meta.feed(page.decode('utf8', 'replace'))
        source = meta.address
        if not re.search(r'[0-9]{3}-[0-9]{4}', source):
            source = unquote(u.path).replace('+', ' ')
        if not re.search(r'[0-9]{3}-[0-9]{4}', source):
            env = {k: v for k, v in os.environ.items() if k not in ('DEBUG', 'PWDEBUG', 'NODE_DEBUG')}
            reader, writer = os.pipe()
            with os.fdopen(reader, 'rb') as pipe:
                with os.fdopen(writer, 'wb'):
                    subprocess.run(['node', str(Path(__file__).with_name('maps.cjs'))],
                                   input=url.encode(), capture_output=True, pass_fds=(writer,),
                                   env=dict(env, MAP_PIPE=str(writer)), check=True, timeout=40)
                source = pipe.read().decode()
        matches = re.findall(r'〒?([0-9]{3})-([0-9]{4})(?![0-9])', source)
        if len(matches) != 1:
            raise ValueError
        postal = ''.join(matches[0])
        return postal, source
    raise ValueError


def tracking(number):
    if not re.fullmatch('[0-9]{11,12}', number):
        raise ValueError
    page = request('https://toi.kuronekoyamato.co.jp/cgi-bin/tneko',
                   urlencode(dict(category=0, number01=number)).encode())
    for encoding in ('utf8', 'cp932'):
        body = plain(page.decode(encoding, 'replace'))
        if number not in body.replace('-', ''):
            continue
        states = re.findall('配達完了|持戻（ご不在）|配達中|輸送中|作業店通過|荷物受付|発送済み|調査中|返品完了', body)
        if states and len(set(states)) == 1:
            return states[0]
    raise ValueError


def main():
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest='action', required=True)
    p = commands.add_parser('plan')
    p.add_argument('sender')
    p.add_argument('recipient')
    p.add_argument('kind', choices=['residence', 'hotel', 'resort'])
    p.add_argument('target', type=date.fromisoformat)
    p.add_argument('--risk', action='append', choices=['holiday', 'weather'], default=[])
    p.add_argument('--own-cover', action='store_true')
    p = commands.add_parser('map')
    p.add_argument('alias')
    p.add_argument('--link-file', required=True)
    p.add_argument('--address-candidate', action='store_true')
    p = commands.add_parser('pack')
    for key in ('length', 'width', 'weight'):
        p.add_argument(key, type=float)
    p.add_argument('--enclosed', action='store_true')
    p.add_argument('--own-cover', action='store_true')
    p = commands.add_parser('track')
    p.add_argument('--number-file', required=True)
    args = parser.parse_args()
    if args.action == 'pack':
        return pack(args.length, args.width, args.weight, args.enclosed, args.own_cover)
    if args.action == 'map':
        import private
        postal, source = resolve(private.value('link', args.link_file))
        path = private.location(args.alias)
        if path.exists():
            record = private.read(path)
            return dict(postal_matches=record.get('postal') == postal)
        record = dict(postal=postal)
        if args.address_candidate:
            match = re.fullmatch(r'(?:日本、?)?〒?[0-9]{3}-[0-9]{4}\s*'
                                 r'([一-龥々]{2,3}[都道府県][一-龥々ぁ-んァ-ヶ０-９0-9ー−－丁目番地号 -]{2,120})',
                                 source.strip())
            if not match:
                raise ValueError
            record['address'] = match[1]
        private.save(path, record)
        return dict(saved_postal=True, unverified_address='address' in record)
    if args.action == 'track':
        import private
        return dict(status=tracking(private.value('number', args.number_file).replace('-', '')))
    day, a, b = transit(profile(args.sender)['postal'], profile(args.recipient)['postal'],
                        args.target, args.kind != 'residence')
    try:
        holiday = holiday_risk(day, args.target)
    except Exception:
        holiday = None
    if holiday:
        args.risk.append('holiday')
    result = schedule(day, args.risk, datetime.now(ZoneInfo('Asia/Tokyo')).date())
    result['holiday_risk'] = holiday
    try:
        result.update(quote(a, b, args.own_cover))
    except Exception:
        result['price_unverified'] = True
    return result


if __name__ == '__main__':
    try:
        print(json.dumps(main(), default=str, ensure_ascii=False))
    except Exception:
        sys.exit('Unverified. Check private inputs, GPG, service response or network privately.')
