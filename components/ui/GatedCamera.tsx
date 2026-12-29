/**
 * The camera view for taking photos, with a gate that says when a photo may be
 * taken (lib/cameraGate: asking too early closes the app on iPhone). Before
 * every capturePhoto: `if (!(await gate.whenReady())) ...`.
 */
import { useLayoutEffect, useState, type ComponentProps } from 'react';
import { Platform } from 'react-native';
import { Camera, type CameraDevice } from 'react-native-vision-camera';

import { crashStep } from '@/lib/analytics';
import { createCameraGate, type CameraGate } from '@/lib/cameraGate';

export function useCameraGate(): CameraGate {
  return useState(() => createCameraGate(Platform.OS === 'ios'))[0];
}

type Props = Omit<ComponentProps<typeof Camera>, 'device' | 'onConfigured' | 'onStarted' | 'onStopped' | 'onInterruptionStarted' | 'onInterruptionEnded'>
  & { gate: CameraGate; device: CameraDevice };

export function GatedCamera({ gate, device, isActive, ...rest }: Props) {
  // Layout effects, so the gate is closed before the camera begins its own
  // work. Another lens on a running camera connects again, with no new start.
  useLayoutEffect(() => () => gate.reset(), [gate]);
  useLayoutEffect(() => gate.reconnecting(), [gate, device.id]);
  useLayoutEffect(() => gate.setActive(isActive), [gate, isActive]);
  return (
    <Camera
      {...rest}
      device={device}
      isActive={isActive}
      onConfigured={() => { crashStep('Camera: connected'); gate.configured(); }}
      onStarted={() => { crashStep('Camera: running'); gate.started(); }}
      onStopped={() => { crashStep('Camera: stopped'); gate.stopped(); }}
      onInterruptionStarted={() => { crashStep('Camera: interrupted'); gate.interrupted(true); }}
      onInterruptionEnded={() => { crashStep('Camera: interruption over'); gate.interrupted(false); }}
    />
  );
}
