"""Internal pipe for the private browser process."""
import json
import sys
from plan import profile

try:
    action, alias = sys.argv[1:]
    if action == 'read':
        with open(3, "w") as pipe:
            json.dump(profile(alias), pipe)
    elif action == 'clear' and alias == 'confirmed':
        import private
        (private.location('home').parent / 'snow.pending').unlink()
    elif action == 'lock':
        import private
        root = private.location('home').parent
        with (root / 'snow.pending').open('x') as marker:
            marker.write(alias)
    else:
        sys.exit(1)
except Exception:
    sys.exit(1)
