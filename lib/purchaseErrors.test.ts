// Run with: deno test --allow-all lib/purchaseErrors.test.ts
//
// A payment the store is still waiting on must not read as a failure, and a
// real failure must carry the store's reason into analytics.

import { assertEquals } from 'jsr:@std/assert@1';
import { cancelProps, describePurchaseError, isPaymentPending } from './purchaseErrors.ts';

Deno.test('a pending payment is recognised in every shape the bridges send', () => {
  assertEquals(isPaymentPending({ code: '20' }), true);
  assertEquals(isPaymentPending({ code: 20 }), true);
  assertEquals(isPaymentPending({ readableErrorCode: 'PaymentPendingError' }), true);
  assertEquals(isPaymentPending({ userInfo: { code: '20' } }), true);
  assertEquals(isPaymentPending({ userInfo: { readableErrorCode: 'PaymentPendingError' } }), true);
});

Deno.test('a decline, a cancel or a bare Error is not pending', () => {
  assertEquals(isPaymentPending({ code: '2', readableErrorCode: 'StoreProblemError' }), false);
  assertEquals(isPaymentPending({ userCancelled: true, code: '1' }), false);
  assertEquals(isPaymentPending(new Error('boom')), false);
  assertEquals(isPaymentPending(undefined), false);
});

Deno.test("a failure keeps the store's own reason", () => {
  const info = describePurchaseError({
    code: '2',
    readableErrorCode: 'StoreProblemError',
    underlyingErrorMessage: 'Your payment method was declined.',
    message: 'There was a problem with the store.',
  });
  assertEquals(info, {
    code: '2',
    readable: 'StoreProblemError',
    underlying: 'Your payment method was declined.',
    message: 'There was a problem with the store.',
  });
});

Deno.test('a bare Error still reports something', () => {
  assertEquals(describePurchaseError(new Error('boom')), {
    code: null,
    readable: 'Error',
    underlying: null,
    message: 'boom',
  });
});

Deno.test('a cancel says how long the store sheet was open and what the store sent', () => {
  const props = cancelProps(
    { userCancelled: true, code: '1', readableErrorCode: 'PurchaseCancelledError', underlyingErrorMessage: 'BillingResponse 1', message: 'Purchase was cancelled.' },
    1_000,
    4_400,
    { priceString: '₹4,099.00', currencyCode: 'INR' },
    7,
  );
  assertEquals(props, {
    seconds_in_sheet: 3.4,
    error_code: '1',
    error_readable: 'PurchaseCancelledError',
    error_underlying: 'BillingResponse 1',
    error_message: 'Purchase was cancelled.',
    price: '₹4,099.00',
    currency: 'INR',
    trial_days: 7,
  });
});

Deno.test('a cancel with nothing to read still reports the time', () => {
  assertEquals(cancelProps(undefined, 0, 12_000, undefined, 0), {
    seconds_in_sheet: 12,
    error_code: null,
    error_readable: null,
    error_underlying: null,
    error_message: null,
    price: null,
    currency: null,
    trial_days: 0,
  });
});
