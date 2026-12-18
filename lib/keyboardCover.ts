/**
 * How far the software keyboard reaches up from the bottom of the screen, from
 * the height React Native reports in a keyboard event.
 *
 * Android (edge-to-edge, always on since SDK 54): RN reports the keyboard's
 * height LESS the navigation bar (ReactRootView: ime().bottom minus
 * systemBars().bottom). But our screens and sheets are drawn under the nav bar,
 * right down to the screen's bottom edge, so anything lifted by the reported
 * height alone (`bottom: h`, `marginBottom: h`) still sits a nav bar's height
 * too low and its lower edge hides behind the keyboard. That was the food bar
 * on Today, cut off by the keyboard's top (Dec 12). Adding the nav bar back
 * gives the real reach.
 *
 * iOS reports the full height from the screen bottom already, so it is kept.
 */
export function coverHeight(reported: number, os: string, navInset: number): number {
  if (!(reported > 0)) return 0;
  if (os !== 'android') return reported;
  return reported + Math.max(0, navInset || 0);
}
