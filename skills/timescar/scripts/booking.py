"""Local duplicate guard for agent-driven Times Car bookings. No network access."""
import os

from session import CONFIG


def _marker():
    CONFIG.mkdir(mode=0o700, parents=True, exist_ok=True)
    if CONFIG.is_symlink() or CONFIG.stat().st_uid != os.getuid() or CONFIG.stat().st_mode & 0o077:
        raise ValueError('Booking requires a private Times Car configuration directory')
    return CONFIG / 'booking-pending'


def submit_once(click, *, approved, current, list_status):
    """Call only after approval. Keep the marker even if the browser raises."""
    if list_status != 'clear':
        raise ValueError('Verify the active list and rule out overlapping bookings first')
    fields = ('station', 'vehicle', 'start', 'end', 'plan', 'options', 'price', 'conditions')
    if not isinstance(approved, dict) or any(
            not isinstance(approved.get(k), str) or not approved[k].strip() for k in fields):
        raise ValueError('Missing approved reservation details')
    if approved is current or approved != current:
        raise ValueError('Recheck the live form and obtain approval for changed terms')
    try:
        fd = os.open(_marker(), os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    except FileExistsError:
        raise ValueError('Previous booking unresolved. Check active reservations first.') from None
    os.close(fd)
    return click()


def reconciled():
    """Call only after independently verifying the outcome of the pending attempt."""
    _marker().unlink()
