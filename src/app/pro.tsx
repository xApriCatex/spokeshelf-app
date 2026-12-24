// Spokeshelf Pro: one purchase, no subscription. Says plainly what it adds and what stays free; the price is the App
// Store's own (never one we typed), and Restore is always here. No countdowns, no "only today".
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect } from 'react';
import { AccessibilityInfo, View } from 'react-native';

import { failed } from '@/components/attempt';
import { notify } from '@/components/confirm';
import { Body, Button, Card, H2, Muted, Screen } from '@/components/ui';
import { buy, FREE_FOREVER, loadPrice, PRO_FEATURES, restore, usePro } from '@/lib/pro';

export default function Pro() {
  const p = usePro();
  // VoiceOver hears a purchase problem as soon as it appears (rule 41l).
  useEffect(() => { if (p.error) AccessibilityInfo.announceForAccessibility(p.error); }, [p.error]);
  // The price is asked for again every time this screen opens: one that failed at launch, or one Apple has changed.
  useFocusEffect(useCallback(() => { void loadPrice(); }, []));

  const onRestore = async () => {
    const r = await restore();
    if (r === 'restored') notify('Pro is on', 'Your purchase was found on this Apple account.');
    else if (r === 'none') notify('No purchase found', 'This Apple account has not bought Spokeshelf Pro. If you used a different Apple account, sign in with it in the App Store and try again.');
    else failed("Couldn't check", "Couldn't reach the App Store. Check your connection and try again.");
  };

  return (
    <Screen edges={['left', 'right', 'bottom']}>
      {p.pro ? (
        <Card>
          <H2>Pro is on</H2>
          <Body>Thank you. Everything below is unlocked on this phone and on any phone signed in to the same Apple account.</Body>
        </Card>
      ) : null}

      <Card>
        <H2>What Pro adds</H2>
        {PRO_FEATURES.map(f => <Body key={f}>• {f}</Body>)}
      </Card>

      <Card>
        <H2>Free, with or without Pro</H2>
        {FREE_FOREVER.map(f => <Body key={f}>• {f}</Body>)}
        <Muted>Nothing you have already added is ever hidden or locked, with or without Pro.</Muted>
      </Card>

      {!p.pro ? (
        <View style={{ gap: 10 }}>
          <Body style={{ fontVariant: ['tabular-nums'] }}>{p.price ? `${p.price}, paid once. No subscription.`
            : p.product === 'failed' ? "One payment, no subscription. Couldn't get the price from the App Store; check your connection and try again."
            : 'One payment, no subscription. Getting the price from the App Store…'}</Body>
          {!p.price && p.product === 'failed' ? <Button label="Try again" kind="quiet" onPress={() => void loadPrice()} hint="Asks the App Store for the price again" /> : null}
          {p.product === 'ready' && p.price ? <Button label={p.busy ? 'Waiting for the App Store…' : `Get Pro for ${p.price}`} onPress={() => void buy()} disabled={p.busy || p.status === 'waiting'} big
            hint="Opens Apple's purchase sheet" /> : null}
        </View>
      ) : null}
      {p.error ? <Muted accessibilityLiveRegion="polite">{p.error}</Muted> : null}

      <View style={{ gap: 6 }}>
        <Button label="Restore purchase" kind="quiet" onPress={() => void onRestore()} disabled={p.busy}
          hint="Checks whether this Apple account already bought Pro" />
        <Muted>Bought Pro before, on this or another iPhone? Restore brings it back at no cost.</Muted>
      </View>
    </Screen>
  );
}
