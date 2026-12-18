"""Search the public Times Car directory with an anonymous, in-memory session."""
import argparse
import html
import json
import sys
import re
from urllib.parse import urlencode
from urllib.request import HTTPCookieProcessor, Request, build_opener


def search(query, by_name, number=1):
    origin = 'https://share.timescar.jp'
    url = origin + '/view/station/search.jsp'
    fields = {'l:loginForm/view/station/search.html': 'l:loginForm',
              'l:loginForm:localSearchKbn': '2' if by_name else '1',
              'l:loginForm:nameAdr-s': query,
              'l:loginForm:doNameAdrSearch.x': '31',
              'l:loginForm:doNameAdrSearch.y': '11'}
    request = Request(url, urlencode(fields).encode(), {'Origin': origin, 'Referer': url})
    opener = build_opener(HTTPCookieProcessor())
    with opener.open(request, timeout=15) as response:
        page = response.read().decode()
    if number > 1:
        last = max(map(int, re.findall(r'list[.]jsp[?]pageNo=(\d+)', page)), default=1)
        if number > last:
            raise ValueError(f'Only {last} page(s) available')
        url = origin + '/view/station/list.jsp?pageNo=' + str(number)
        with opener.open(Request(url, headers={'Referer': origin + '/view/station/list.jsp'}),
                         timeout=15) as response:
            page = response.read().decode()
    return parse(page, number)


def parse(page, number):
    if number == 1 and '<li>検索に該当するステーションがありません。</li>' in page:
        return dict(page=1, total=0, stations=[])
    current = re.search(r'id="pageNo-hidden"[^>]*value="(\d+)"', page)
    if not current or int(current[1]) != number:
        raise ValueError('Could not verify station page')
    stations = []
    for row in re.findall(r'<tr\b.*?</tr>', page, re.S):
        name = re.search(r'id="stationNm">([^<]+)', row)
        code = re.search(r'detail.jsp\?scd=([A-Z0-9]{4})\b', row)
        address = re.search(r'id="adr1">([^<]+)', row)
        if name and code:
            stations.append(dict(code=code[1], name=html.unescape(name[1]),
                                 address=html.unescape(address[1]) if address else ''))
    count = re.search(r'id="naviResultCount-hidden"[^>]*value="(\d+)"', page)
    if not count or (int(count[1]) and not stations):
        raise ValueError('Incomplete station search results')
    return dict(page=number, total=int(count[1]), stations=stations)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--name', action='store_true')
    parser.add_argument('--page', type=int, default=1)
    parser.add_argument('--json', action='store_true')
    parser.add_argument('query')
    args = parser.parse_args()
    if args.page < 1:
        parser.error('Page must be positive')
    try:
        result = search(args.query, args.name, args.page)
    except (ValueError, OSError) as error:
        sys.exit(f'Station search failed. {error}')
    if args.json:
        print(json.dumps(result, ensure_ascii=False))
    else:
        for row in result['stations']:
            print(row['code'], row['name'], row['address'])
        print(f"Page {args.page}. Total hits {result['total']}")
