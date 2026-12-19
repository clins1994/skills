"""Guard a single, explicitly authorized, fee-free cancellation."""
import datetime as dt
import os
import secrets
from zoneinfo import ZoneInfo

from booking import _locked_marker


def cancel_once(click, *, approved, current, protected_ids, free_until):
    """Compare independent active-list and cancellation review details."""
    required = ('account', 'reservation', 'station', 'vehicle', 'start', 'end')
    if not isinstance(approved, dict) or any(
            not isinstance(approved.get(k), str) or not approved[k].strip()
            for k in required):
        raise ValueError('Incomplete cancellation target')
    if approved is current or approved != current or current['reservation'] in protected_ids:
        raise ValueError('Cancellation target changed or protected')
    if current.get('fee_yen') != 0 or type(current['fee_yen']) is not int:
        raise ValueError('Only verified free cancellations are supported')
    start = dt.datetime.fromisoformat(current['start'])
    now = dt.datetime.now(ZoneInfo('Asia/Tokyo'))
    if start.tzinfo is None or free_until.tzinfo is None or not now < free_until < start:
        raise ValueError('Free cancellation window not confirmed')
    with _locked_marker() as booking_marker:
        if booking_marker.exists():
            raise ValueError('Resolve pending booking first')
        marker = booking_marker.with_name('cancellation-pending')
        try:
            fd = os.open(marker, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        except FileExistsError:
            raise ValueError('Prior cancellation unresolved') from None
        with os.fdopen(fd, 'w', encoding='ascii') as stream:
            stream.write(secrets.token_hex(16))
    return click()


def pending_attempt():
    with _locked_marker() as marker:
        return marker.with_name('cancellation-pending').read_text(encoding='ascii')


def reconciled(attempt_id):
    with _locked_marker() as marker:
        pending = marker.with_name('cancellation-pending')
        if not attempt_id or pending.read_text(encoding='ascii') != attempt_id:
            raise ValueError('Pending cancellation changed')
        pending.unlink()
