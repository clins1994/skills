"""Search the public Times Car directory with an anonymous, in-memory session."""
import argparse
import html
import re
from urllib.parse import urlencode
from urllib.request import HTTPCookieProcessor, Request, build_opener


def search(query, by_name):
    origin = 'https://share.timescar.jp'
    url = origin + '/view/station/search.jsp'
    fields = {'l:loginForm/view/station/search.html': 'l:loginForm',
              'l:loginForm:localSearchKbn': '2' if by_name else '1',
              'l:loginForm:nameAdr-s': query,
              'l:loginForm:doNameAdrSearch.x': '31',
              'l:loginForm:doNameAdrSearch.y': '11'}
    request = Request(url, urlencode(fields).encode(), {'Origin': origin, 'Referer': url})
    with build_opener(HTTPCookieProcessor()).open(request, timeout=15) as response:
        page = response.read().decode()
    for row in re.findall(r'<tr\b.*?</tr>', page, re.S):
        name = re.search(r'id="stationNm">([^<]+)', row)
        code = re.search(r'detail.jsp\?scd=([A-Z0-9]{4})\b', row)
        address = re.search(r'id="adr1">([^<]+)', row)
        if name and code:
            print(code[1], html.unescape(name[1]), html.unescape(address[1]) if address else '')
    count = re.search(r'id="naviResultCount-hidden"[^>]*value="(\d+)"', page)
    print('First page only. Total hits', count[1] if count else 'unknown. Check spelling or site response.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--name', action='store_true')
    parser.add_argument('query')
    args = parser.parse_args()
    search(args.query, args.name)
