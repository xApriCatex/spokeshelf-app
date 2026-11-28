"""Judges the sleep-timer proof: did playback stop by itself about 5 minutes after the timer was set, while the app
was in the background, and not before? (App Pipeline/PLAYBOOK-qa.md; the brief's Spokeshelf condition.)

    python3 check_sleep.py <samples file>     each line: "<seconds since the timer was set> <saved place in seconds>"
    python3 check_sleep.py --selftest         judges hand-made samples, including ones that must fail (APP-CHECKLIST 43ad)

The samples are the app's own saved place, read from its database by run.sh while the app sits in the background.
The app saves its place every few seconds while playing, so:
- the place must keep moving well past 4 minutes (it was really playing in the background, not frozen by iOS),
- the last move must come between 4m40s and 5m20s after the timer was set (the timer, not something else, stopped it),
- and the place must then stay still for at least a minute (it stayed stopped).
"""
import sys

SET_TO = 300          # the 5-minute timer the flow picked
EARLY, LATE = 280, 320
STILL_FOR = 60


def judge(samples):
    """Returns (ok, words)."""
    if len(samples) < 10:
        return False, f'only {len(samples)} samples'
    t0, at0 = samples[0]
    # The last moment the place moved forward by more than a second.
    last_move = None
    prev = at0
    for t, at in samples[1:]:
        if at > prev + 1:
            last_move = t
        prev = max(prev, at)
    if last_move is None:
        return False, 'the place never moved: nothing was playing in the background'
    moved_by_4min = max((at for t, at in samples if t <= 250), default=at0) - at0
    if moved_by_4min < 180:
        return False, (f'the place moved only {moved_by_4min:.0f} s in the first 4 minutes: playback did not carry on in '
                       'the background (iOS held the app back, or the player stalled)')
    if last_move < EARLY:
        return False, f'playback stopped {last_move:.0f} s after the timer was set: too early for a 5-minute timer'
    if last_move > LATE:
        return False, f'playback was still going {last_move:.0f} s after the timer was set: the timer did not stop it'
    still = samples[-1][0] - last_move
    if still < STILL_FOR:
        return False, f'the place stayed still for only {still:.0f} s after stopping (needs {STILL_FOR})'
    return True, (f'playing in the background, moved {moved_by_4min:.0f} s in the first 4 minutes; stopped by itself '
                  f'{last_move:.0f} s after the 5-minute timer was set; stayed stopped for {still:.0f} s')


def sample(stop_at, stall_at=None, until=420, start=5.0):
    out = []
    for t in range(0, until + 1, 10):
        end = min(t, stop_at)
        if stall_at is not None:
            end = min(end, stall_at)
        out.append((float(t), start + end))
    return out


def selftest():
    cases = [
        ('stops on time', sample(300), True),
        ('stops at 290 s', sample(290), True),
        ('never stops', sample(10_000), False),
        ('stops at 2 minutes', sample(120), False),
        ('frozen when sent to the background', sample(300, stall_at=10), False),
        ('stops at 6 minutes', sample(360), False),
        ('stops on time but samples end too soon', sample(300, until=330), False),
        ('nothing ever plays', [(float(t), 5.0) for t in range(0, 421, 10)], False),
        ('too few samples', sample(300)[:5], False),
    ]
    bad = 0
    for name, s, want in cases:
        ok, words = judge(s)
        mark = 'ok' if ok == want else 'WRONG'
        if ok != want:
            bad += 1
        print(f'  selftest {name}: {"pass" if ok else "fail"} ({words}) {mark}')
    return bad == 0


def main():
    if sys.argv[1:] == ['--selftest']:
        sys.exit(0 if selftest() else 1)
    samples = []
    for line in open(sys.argv[1]):
        parts = line.split()
        if len(parts) == 2:
            try:
                samples.append((float(parts[0]), float(parts[1])))
            except ValueError:
                pass
    ok, words = judge(samples)
    print(('Sleep timer: ' if ok else 'FAILED: sleep timer: ') + words)
    sys.exit(0 if ok else 1)


if __name__ == '__main__':
    main()
