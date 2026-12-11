/**
 * Which over-the-air update a phone runs, as PostHog super properties.
 *
 * PostHog's own $app_version / $app_build name the store binary (1.0.6, 160),
 * which stays the same through every OTA. These props name the JS bundle the
 * phone actually runs, so "is this phone on the newest OTA?" is a filter on
 * any event: ota_update_id against the id `eas update` printed.
 *
 * lib/analytics.ts registers them once, right after the client is created,
 * and again after a sign-out reset (reset() wipes super properties).
 *
 * Pure: no React Native imports, so the rules run under Deno
 * (lib/otaProps.test.ts). The caller passes in what expo-updates reports.
 */

export type UpdatesInfo = {
  /** Updates.isEnabled: false in Expo Go and dev clients without updates. */
  isEnabled: boolean;
  /** Updates.updateId: UUID of the running bundle (null in dev). */
  updateId: string | null | undefined;
  /** Updates.channel: build channel from eas.json (production, preview...). */
  channel: string | null | undefined;
  /** Updates.runtimeVersion: which OTAs this binary can run. */
  runtimeVersion: string | null | undefined;
  /** Updates.createdAt: when the running bundle was published. */
  createdAt: Date | null | undefined;
  /** Updates.isEmbeddedLaunch: true when running the JS built into the binary. */
  isEmbeddedLaunch: boolean;
};

export type OtaProps = {
  ota_enabled: boolean;
  ota_update_id?: string;
  ota_channel?: string;
  ota_runtime_version?: string;
  ota_created_at?: string;
  ota_is_embedded?: boolean;
};

/**
 * Updates disabled (dev, Expo Go): only ota_enabled=false, so a dev event
 * never looks like it came from some real update. Otherwise every field
 * expo-updates gave; missing ones are left out rather than sent as null.
 */
export function otaSuperProps(u: UpdatesInfo | null | undefined): OtaProps {
  if (!u || !u.isEnabled) return { ota_enabled: false };
  const props: OtaProps = { ota_enabled: true, ota_is_embedded: !!u.isEmbeddedLaunch };
  if (u.updateId) props.ota_update_id = u.updateId;
  if (u.channel) props.ota_channel = u.channel;
  if (u.runtimeVersion) props.ota_runtime_version = u.runtimeVersion;
  const created = u.createdAt instanceof Date ? u.createdAt.getTime() : NaN;
  if (Number.isFinite(created)) props.ota_created_at = new Date(created).toISOString();
  return props;
}
