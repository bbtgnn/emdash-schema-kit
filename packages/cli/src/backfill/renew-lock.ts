/**
 * Coalesce concurrent lock-renewal calls into a single in-flight promise so
 * concurrent worker pools never issue overlapping `lock/renew` CAS requests.
 */
export function coalesceRenew(renewLock: () => Promise<void>): () => Promise<void> {
	let inFlight: Promise<void> | null = null;
	return () => {
		if (!inFlight) {
			let pending: Promise<void>;
			try {
				pending = renewLock();
			} catch (err) {
				return Promise.reject(err);
			}
			inFlight = pending.finally(() => {
				inFlight = null;
			});
		}
		return inFlight;
	};
}
