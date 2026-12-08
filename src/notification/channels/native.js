/**
 * SPDX-FileCopyrightText: 2026 TigerSprite Team
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export function createNativeChannel({ getSettings }) {
	const visibleNotifications = new Map()

	function show({ title, body, messageKeys = [], onClick }) {
		const settings = getSettings()
		if (!settings.nativeNewMail
			|| !('Notification' in window)
			|| Notification.permission !== 'granted'
			|| !document.hidden) {
			return
		}

		const notification = new Notification(title, {
			body,
			tag: 'yoomail-new-mail',
		})
		visibleNotifications.set(notification, new Set(messageKeys))
		notification.onclick = function() {
			window.focus()
			if (typeof onClick === 'function') {
				onClick()
			}
			notification.close()
			visibleNotifications.delete(notification)
		}
		window.setTimeout(function() {
			notification.close()
			visibleNotifications.delete(notification)
		}, 8000)
	}

	function closeByMessageKeys(messageKeys) {
		if (!Array.isArray(messageKeys) || messageKeys.length === 0) {
			return
		}

		const keys = new Set(messageKeys)
		for (const [notification, notificationKeys] of visibleNotifications.entries()) {
			if ([...notificationKeys].some((key) => keys.has(key))) {
				notification.close()
				visibleNotifications.delete(notification)
			}
		}
	}

	function closeAll() {
		for (const notification of visibleNotifications.keys()) {
			notification.close()
		}
		visibleNotifications.clear()
	}

	return {
		show,
		closeByMessageKeys,
		closeAll,
	}
}
