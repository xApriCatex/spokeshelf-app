"""Judges the sleep-timer proof: did playback stop by itself about 5 minutes after the timer was set, while the app
was in the background, and not before? (App Pipeline/PLAYBOOK-qa.md; the brief's Spokeshelf condition.)

    python3 check_sleep.py <samples file>     each line: "<seconds since set, before the read> <saved place> <seconds after the read>"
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
    """Returns (ok, words). Each sample is (clock before the read, saved place, clock after the read)."""
    if len(samples) < 10:
        return False, f'only {len(samples)} samples'
    tb0, at0, ta0 = samples[0]
    # The last sample whose place moved forward by more than a second.
    last = None
    prev = at0
    for i, (tb, at, ta) in enumerate(samples[1:], 1):
        if at > prev + 1:
            last = i
        prev = max(prev, at)
    if last is None:
        return False, 'the place never moved: nothing was playing in the background'
    moved_by_4min = max((at for tb, at, ta in samples if ta <= 250), default=at0) - at0
    if moved_by_4min < 180:
        return False, (f'the place moved only {moved_by_4min:.0f} s in the first 4 minutes: playback did not carry on in '
                       'the background (iOS held the app back, or the player stalled)')
    if last == len(samples) - 1:
        return False, f'playback was still going {samples[last][0]:.0f} s after the timer was set: the timer did not stop it'
    # A read can take tens of seconds on a busy Mac, so the stop is only known to lie between the start of the last
    # moving read and the end of the first still one (run 46173138341: a read-start clock made 300 s look like 269 s).
    # The move to the last place happened after the read before it began, not after the moving read began: a stall
    # between two reads (106 s in run 50067445541) made an on-time stop look 395 s late.
    lo, hi = samples[last - 1][0], samples[last + 1][2]
    if hi - lo > 90:
        return False, f'the samples around the stop are {hi - lo:.0f} s apart: too far apart to time it'
    if hi < EARLY:
        return False, f'playback stopped by {hi:.0f} s after the timer was set: too early for a 5-minute timer'
    if lo > LATE:
        return False, f'playback was still going {lo:.0f} s after the timer was set: the timer did not stop it'
    # Second, independent measure: how much of the book played after the timer was set (normal speed).
    played_lo, played_hi = samples[-1][1] - at0 + tb0, samples[-1][1] - at0 + ta0
    if played_hi < EARLY or played_lo > LATE:
        return False, f'{played_lo:.0f} s of the book played after the timer was set: not a 5-minute stop'
    still = samples[-1][0] - samples[last][2]
    if still < STILL_FOR:
        return False, f'the place stayed still for only {still:.0f} s after stopping (needs {STILL_FOR})'
    return True, (f'playing in the background, moved {moved_by_4min:.0f} s in the first 4 minutes; stopped by itself '
                  f'between {lo:.0f} and {hi:.0f} s after the 5-minute timer was set, {played_lo:.0f} s of the book '
                  f'played; stayed stopped for {still:.0f} s')


def sample(stop_at, stall_at=None, until=420, start=5.0):
    out = []
    for t in range(0, until + 1, 10):
        end = min(t, stop_at)
        if stall_at is not None:
            end = min(end, stall_at)
        out.append((float(t), start + end, float(t)))
    return out


# Run 46173138341, build 4: an on-time stop with reads that took up to 40 s (the old judge called it 269 s, too early).
SLOW_READS = [(15.0, 186.0, 15.0), (26.1, 197.0, 26.1), (37.6, 209.0, 37.6), (48.7, 219.0, 48.7), (60.2, 229.0, 60.2),
              (71.2, 245.0, 71.2), (82.9, 255.5, 82.9), (93.6, 266.0, 93.6), (104.6, 276.5, 104.6),
              (115.6, 286.5, 115.6), (128.0, 301.5, 128.0), (140.3, 312.0, 140.3), (152.4, 322.5, 152.4),
              (164.1, 338.0, 164.1), (175.6, 348.5, 175.6), (192.2, 363.5, 192.2), (205.9, 379.5, 205.9),
              (221.9, 410.0, 247.0), (247.0, 425.5, 268.6), (268.6, 471.0, 309.8)] + [
              (float(t), 471.0, float(t) + 1) for t in range(310, 580, 11)]


def selftest():
    cases = [
        ('stops on time', sample(300), True),
        ('stops at 290 s', sample(290), True),
        ('never stops', sample(10_000), False),
        ('stops at 2 minutes', sample(120), False),
        ('frozen when sent to the background', sample(300, stall_at=10), False),
        ('stops at 6 minutes', sample(360), False),
        ('stops on time but samples end too soon', sample(300, until=330), False),
        ('nothing ever plays', [(float(t), 5.0, float(t)) for t in range(0, 421, 10)], False),
        ('too few samples', sample(300)[:5], False),
        ('on time, slow reads (run 46173138341)', SLOW_READS, True),
        ('stops at 4 minutes, slow reads', [(tb, min(at, 425.5), ta) for tb, at, ta in SLOW_READS], False),
        ('stop hidden in a 2-minute gap', [s for s in sample(300) if not 200 < s[0] < 330], False),
        ('stop inside a 106 s stall (run 50067445541): untimeable, not late',
         [s for s in sample(300) if not 270 < s[0] < 370], False),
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
        if len(parts) in (2, 3):
            try:
                samples.append((float(parts[0]), float(parts[1]), float(parts[-1])))
            except ValueError:
                pass
    ok, words = judge(samples)
    print(('Sleep timer: ' if ok else 'FAILED: sleep timer: ') + words)
    sys.exit(0 if ok else 1)


if __name__ == '__main__':
    main()
