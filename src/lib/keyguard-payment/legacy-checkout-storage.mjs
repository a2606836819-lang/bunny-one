const LEGACY_CHECKOUT_KEYS = [
  'keyguard.checkout.production.v1',
  'keyguard.checkout.production.attempt.v1',
  'keyguard.checkout.production.history.v1',
  'keyguard.checkout.test.v1',
  'keyguard.checkout.test.attempt.v1',
  'keyguard.checkout.mock.v1',
];

export function clearLegacyCheckoutStorage(browser) {
  for (const name of ['sessionStorage', 'localStorage']) {
    try {
      const storage = browser[name];
      for (const key of LEGACY_CHECKOUT_KEYS) storage.removeItem(key);
    } catch { /* Checkout remains usable when browser storage is unavailable. */ }
  }
}
