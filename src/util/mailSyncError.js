/**
 * SPDX-FileCopyrightText: 2026 TigerSprite Team
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { showError } from '@nextcloud/dialogs'
import { translate as t } from '@nextcloud/l10n'

const lastShownAt = new Map()
const COOLDOWN_MS = 5 * 60 * 1000

/**
 * Show a toast for a failed mailbox/message sync.
 *
 * Background syncs run frequently, so identical errors are rate-limited per
 * account/message. Manual refreshes pass force=true.
 */
export function showMailSyncError(error, { force = false } = {}) {
	const responseData = error?.response?.data
	const backendMessage = typeof responseData?.message === 'string'
		? responseData.message
		: ''

	const message = backendMessage && backendMessage !== 'Server error'
		? backendMessage
		: t('yoomail', 'Could not fetch mail. Please try again later.')

	// The message itself already contains the account for authentication
	// failures, and using it as the key also deduplicates the same failure
	// reported from different sync call sites.
	const key = message
	const now = Date.now()
	if (!force && (lastShownAt.get(key) ?? 0) + COOLDOWN_MS > now) {
		return
	}

	lastShownAt.set(key, now)
	showError(message)
}
