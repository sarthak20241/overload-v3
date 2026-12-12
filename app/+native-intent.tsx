import { widgetLinkTarget } from '@/lib/widgetLinks';

/** Every link that opens the app passes here first (expo-router). */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string {
  return widgetLinkTarget(path, initial) ?? '';
}
