/**
 * SPDX-FileCopyrightText: 2026 TigerSprite Team
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { wait } from './wait.js'

const DEFAULT_DELAYS = [500, 1500, 3000]

function isRetryable(error) {
	const status = error?.response?.status
	if (!status) {
		// Network error or no response from the server.
		return true
	}

	return status >= 500 || status === 408 || status === 429
}

/**
 * Retry an async operation for transient failures.
 *
 * Permanent 4xx responses are not retried. The last error is re-thrown after
 * all attempts have been exhausted.
 */
export async function retryRequest(operation, { attempts = 3, delays = DEFAULT_DELAYS } = {}) {
	let lastError
	const totalAttempts = Math.max(1, attempts)

	for (let attempt = 0; attempt < totalAttempts; attempt++) {
		try {
			return await operation()
		} catch (error) {
			lastError = error
			if (attempt >= totalAttempts - 1 || !isRetryable(error)) {
				break
			}

			const delay = delays[Math.min(attempt, delays.length - 1)] ?? 0
			if (delay > 0) {
				await wait(delay)
			}
		}
	}

	throw lastError
}
