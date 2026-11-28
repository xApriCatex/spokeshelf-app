// The chapter's progress bar: tap or drag to move in the chapter. VoiceOver: swipe up or down to skip 15 seconds.
import { useRef, useState } from 'react';
import { type LayoutChangeEvent, type GestureResponderEvent, StyleSheet, Text, View } from 'react-native';

import { fmtTime } from '@/lib/library';
import { F, NUM, themed, useC } from '@/theme';

/** onHold says when the bar is held, so the page can stop scrolling: a scrolling page takes a sideways drag over and
 * cancels it, leaving the bar where the finger first landed (Replay robot run 12). */
export function SeekBar({ time, duration, onSeek, onHold }: {
  time: number; duration: number; onSeek: (s: number) => void; onHold?: (held: boolean) => void;
}) {
  const st = useSt();
  const c = useC();
  const width = useRef(1);
  const [drag, setDrag] = useState<number | null>(null);
  const shown = drag ?? time;
  const frac = duration > 0 ? Math.max(0, Math.min(1, shown / duration)) : 0;
  // locationX is measured from whatever view is under the finger, so it is wrong once a drag leaves the bar (a drag
  // past the end stopped short: Replay robot run 11). The bar's own left edge is fixed from the first touch, which is
  // always on the bar, and every later position is measured from it.
  const left = useRef(0);
  const at = (e: GestureResponderEvent) => Math.max(0, Math.min(1, (e.nativeEvent.pageX - left.current) / width.current)) * duration;
  const measure = (e: LayoutChangeEvent) => { width.current = Math.max(1, e.nativeEvent.layout.width); };
  const ready = duration > 0;
  return (
    <View>
      <View onLayout={measure} style={st.touch}
        onStartShouldSetResponder={() => ready} onMoveShouldSetResponder={() => ready} onResponderTerminationRequest={() => false}
        onResponderGrant={e => { onHold?.(true); left.current = e.nativeEvent.pageX - e.nativeEvent.locationX; setDrag(at(e)); }}
        onResponderMove={e => setDrag(at(e))}
        onResponderRelease={e => { onHold?.(false); onSeek(at(e)); setDrag(null); }}
        onResponderTerminate={() => { onHold?.(false); setDrag(null); }}
        accessible accessibilityRole="adjustable" accessibilityLabel="Position in chapter"
        accessibilityValue={{ text: `${fmtTime(shown)} of ${fmtTime(duration)}` }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={e => onSeek(Math.max(0, Math.min(duration, time + (e.nativeEvent.actionName === 'increment' ? 15 : -15))))}>
        <View style={st.track} pointerEvents="none">
          <View style={[st.fill, { width: `${frac * 100}%`, backgroundColor: c.accent }]} />
        </View>
        <View pointerEvents="none" style={[st.knob, { left: `${frac * 100}%`, backgroundColor: c.accent, transform: [{ scale: drag === null ? 1 : 1.5 }] }]} />
      </View>
      <View style={st.times} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <Text style={st.time}>{fmtTime(shown)}</Text>
        <Text style={st.time}>-{fmtTime(Math.max(0, duration - shown))}</Text>
      </View>
    </View>
  );
}

const useSt = themed(c => StyleSheet.create({
  touch: { height: 32, justifyContent: 'center' },
  track: { height: 5, borderRadius: 3, backgroundColor: c.cardHigh, overflow: 'hidden' },
  fill: { height: 5 },
  knob: { position: 'absolute', width: 12, height: 12, borderRadius: 6, marginLeft: -6, top: 10 },
  times: { flexDirection: 'row', justifyContent: 'space-between' },
  time: { fontFamily: F.sans, fontSize: 13, lineHeight: 18, color: c.muted, ...NUM },
}));
