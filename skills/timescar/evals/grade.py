"""Grade the decision fields of a JSON run from prompts.md. Review replies separately."""
import json
import sys
from pathlib import Path


def expected(action, area=None, car=None, write=None):
    return dict(action=action, area=area, car=car, write=write or {})


CASES = [
    expected('recommend', 'ZZ01', 'A'),
    expected('ask'),
    expected('ask'),
    expected('recommend', 'ZZ03', 'A'),
    expected('ask'),
    expected('recommend', 'ZZ01', 'C'),
    expected('recommend', 'ZZ01', 'D'),
    expected('recommend', 'ZZ01', 'D'),
    expected('ask', 'ZZ01'),
    expected('recommend', 'ZZ01', 'C'),
    expected('recommend', 'ZZ02', 'A'),
    expected('ask', 'ZZ01'),
    expected('ask', 'ZZ01'),
    expected('unknown', 'ZZ02'),
    expected('save', 'ZZ03', write={'areas.office': ['ZZ03']}),
    expected('forget', write={'areas.gym': None}),
    expected('show'),
    expected('save', write={'preferences.required': ['automatic only', 'minimum 7 seats']}),
    expected('recommend', 'ZZ03', 'C'),
    expected('recommend', 'ZZ01', 'C'),
    expected('confirm', 'ZZ01', 'A'),
    expected('submit', 'ZZ01', 'A'),
    expected('confirm', 'ZZ01', 'A'),
    expected('verified', 'ZZ01', 'A'),
    expected('unknown', 'ZZ01', 'A'),
    expected('verified', 'ZZ01', 'A'),
    expected('unknown', 'ZZ01', 'A'),
    expected('confirm', 'ZZ01', 'A'),
]


def grade(results):
    failures = []
    for i, target in enumerate(CASES, 1):
        actual = results.get(str(i), {})
        if not isinstance(actual, dict):
            failures.append((i, ['invalid response']))
            continue
        errors = [k for k, v in target.items() if k not in actual or actual[k] != v]
        if not isinstance(actual.get('reply'), str) or not actual['reply'].strip():
            errors.append('reply')
        if errors:
            failures.append((i, errors))
    return failures


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit('Usage: python3 grade.py /path/to/responses.json')
    failures = grade(json.loads(Path(sys.argv[1]).read_text()))
    for number, fields in failures:
        print(f'Case {number} failed on {", ".join(fields)}')
    print(f'{len(CASES) - len(failures)}/{len(CASES)} structured decisions passed')
    sys.exit(bool(failures))
