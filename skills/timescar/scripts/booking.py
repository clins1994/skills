"""Local duplicate guard for agent-driven Times Car bookings. No network access."""
from contextlib import contextmanager
import fcntl
import os
import secrets

from session import CONFIG


@contextmanager
def _locked_marker():
    CONFIG.mkdir(mode=0o700, parents=True, exist_ok=True)
    if CONFIG.is_symlink() or CONFIG.stat().st_uid != os.getuid() or CONFIG.stat().st_mode & 0o077:
        raise ValueError('Booking requires a private Times Car configuration directory')
    # Lock the stable directory, since the marker is replaced between attempts.
    fd = os.open(CONFIG, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        yield CONFIG / 'booking-pending'
    finally:
        os.close(fd)


def submit_once(click, *, approved, current, list_status):
    """Call only after approval. Keep the marker even if the browser raises."""
    if list_status != 'clear':
        raise ValueError('Verify the active list and rule out overlapping bookings first')
    fields = ('account', 'station', 'vehicle', 'start', 'end', 'plan', 'options', 'price', 'conditions')
    if not isinstance(approved, dict) or any(
            not isinstance(approved.get(k), str) or not approved[k].strip() for k in fields):
        raise ValueError('Missing approved reservation details')
    if approved is current or approved != current:
        raise ValueError('Recheck the live form and obtain approval for changed terms')
    with _locked_marker() as marker:
        if marker.with_name('cancellation-pending').exists():
            raise ValueError('Resolve pending cancellation first')
        try:
            fd = os.open(marker, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        except FileExistsError:
            raise ValueError('Previous booking unresolved. Check active reservations first.') from None
        with os.fdopen(fd, 'w', encoding='ascii') as stream:
            stream.write(secrets.token_hex(16))
    return click()


def pending_attempt():
    """Capture the attempt ID before checking the reservation list."""
    with _locked_marker() as marker:
        attempt_id = marker.read_text(encoding='ascii')
        if not attempt_id:
            raise ValueError('Cannot identify the pending booking')
        return attempt_id


def reconciled(attempt_id):
    """Clear only the attempt whose outcome was independently verified."""
    with _locked_marker() as marker:
        if not attempt_id or marker.read_text(encoding='ascii') != attempt_id:
            raise ValueError('Pending booking changed. Verify the new attempt separately.')
        marker.unlink()
