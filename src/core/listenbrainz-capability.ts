// Firefox can transmit the provider's required contact-identifying User-Agent.
// Installed Chromium Options and background contexts strip this header.
export function supportsListenBrainzDelivery(): boolean {
  return import.meta.env.BROWSER === 'firefox';
}

export function requireListenBrainzDelivery(): void {
  if (!supportsListenBrainzDelivery()) throw new Error('ListenBrainz delivery requires Firefox.');
}
