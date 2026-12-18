import { widgetLinkTarget } from '@/lib/widgetLinks';

/** Every link that opens the app passes here first. An empty path: expo-router goes nowhere (its link/linking.js subscribe). */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string {
  return widgetLinkTarget(path, initial) ?? '';
}
