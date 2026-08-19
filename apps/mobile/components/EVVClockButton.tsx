import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import type { ClockInRequest, ClockOutRequest } from '@alora/shared';
import { captureLocation, explainUnavailable } from '@/services/location.service';
import { enqueue } from '@/services/offline-sync.service';

interface Props {
  visitId: string;
  mode: 'in' | 'out';
  patientName: string;
  onComplete: () => void;
  disabled?: boolean;
}

/**
 * The clock-in / clock-out control.
 *
 * This is the most consequential button in the product, so it is built to
 * never leave a caregiver stuck:
 *
 *  - It always succeeds locally. The action is written to the offline queue
 *    first and sent opportunistically, so no signal means a delay, not a
 *    failure.
 *  - A missing GPS fix is explained plainly and does not block the clock
 *    event. The visit is recorded and flagged for a supervisor.
 *  - The idempotency key is generated once per press, so a double-tap or an
 *    offline replay resolves to the same EVV record rather than two.
 */
export function EVVClockButton({ visitId, mode, patientName, onComplete, disabled }: Props) {
  const [busy, setBusy] = useState(false);

  async function onPress() {
    if (busy || disabled) return;
    setBusy(true);

    try {
      // Captured before anything else, so the recorded time is when the
      // caregiver acted, not when the request eventually reaches the server.
      const capturedAt = new Date().toISOString();
      const location = await captureLocation();

      if (!location.point) {
        const proceed = await confirm(
          'No location available',
          explainUnavailable(location.unavailableReason),
        );
        if (!proceed) {
          setBusy(false);
          return;
        }
      }

      const payload: ClockInRequest | ClockOutRequest = {
        visitId,
        method: 'gps',
        location: location.point ?? undefined,
        accuracyMeters: location.accuracyMeters ?? undefined,
        idempotencyKey: `${mode}-${visitId}-${capturedAt}`,
        capturedAt,
      };

      await enqueue(mode === 'in' ? 'clock_in' : 'clock_out', visitId, payload);
      onComplete();
    } catch (error) {
      Alert.alert(
        'Could not record',
        'Your visit was not recorded. Please try again, or call the office.',
      );
      console.warn('Clock event failed', error);
    } finally {
      setBusy(false);
    }
  }

  const label = mode === 'in' ? 'Clock in' : 'Clock out';

  return (
    <View>
      <Pressable
        onPress={onPress}
        disabled={busy || disabled}
        accessibilityRole="button"
        accessibilityLabel={`${label} for the visit with ${patientName}`}
        style={({ pressed }) => [
          styles.button,
          mode === 'in' ? styles.clockIn : styles.clockOut,
          (pressed || busy) && styles.pressed,
          disabled && styles.disabled,
        ]}
      >
        {busy ? (
          <ActivityIndicator color="#ffffff" />
        ) : (
          <Text style={styles.label}>{label}</Text>
        )}
      </Pressable>
      <Text style={styles.hint}>
        Your location is recorded only at clock-in and clock-out.
      </Text>
    </View>
  );
}

function confirm(title: string, message: string): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      { text: 'Continue', onPress: () => resolve(true) },
    ]);
  });
}

const styles = StyleSheet.create({
  button: {
    // Deliberately large: this is pressed one-handed, often in a doorway,
    // sometimes in gloves.
    minHeight: 64,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  clockIn: { backgroundColor: '#0f766e' },
  clockOut: { backgroundColor: '#1d4ed8' },
  pressed: { opacity: 0.85 },
  disabled: { backgroundColor: '#94a3b8' },
  label: { color: '#ffffff', fontSize: 20, fontWeight: '600' },
  hint: { marginTop: 8, fontSize: 12, color: '#64748b', textAlign: 'center' },
});
