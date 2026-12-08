/**
 * SPDX-FileCopyrightText: 2026 TigerSprite Team
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { claimTopAppIconMessages } from '../mailEvents.js'
import { readJson, removeStorage, writeJson } from '../storage.js'

export const APP_ICON_ALERT_KEY = 'yoomail-global-notifier-app-icon-alert'

export function createTopIconChannel({ getSettings, isYooMailPage, getInitialUnreadByAccount }) {
	let appIconStyle = null
	let appMenuObserver = null

	function topAppLink() {
		return document.querySelector('.app-menu-entry__link[href*="/apps/yoomail"]')
	}

	function ensureStyle() {
		if (appIconStyle !== null || !document.head) {
			return
		}

		appIconStyle = document.createElement('style')
		appIconStyle.id = 'yoomail-global-app-icon-alert-style'
		appIconStyle.textContent = `
			.app-menu-entry__link.yoomail-app-icon-alert {
				position: relative;
			}
			.app-menu-entry__link.yoomail-app-icon-alert::after {
				content: "";
				position: absolute;
				top: 8px;
				right: 8px;
				width: 8px;
				height: 8px;
				border: 2px solid color-mix(in srgb, var(--color-main-background) 92%, transparent);
				border-radius: 50%;
				background: var(--color-primary-element);
				box-shadow:
					0 0 0 1px color-mix(in srgb, var(--color-main-text) 14%, transparent),
					0 2px 6px color-mix(in srgb, var(--color-primary-element) 42%, transparent);
				animation: yoomail-app-icon-alert-pulse 2.4s ease-out infinite;
				pointer-events: none;
			}
			@keyframes yoomail-app-icon-alert-pulse {
				0% {
					box-shadow:
						0 0 0 1px color-mix(in srgb, var(--color-main-text) 14%, transparent),
						0 0 0 0 color-mix(in srgb, var(--color-primary-element) 32%, transparent);
				}
				70% {
					box-shadow:
						0 0 0 1px color-mix(in srgb, var(--color-main-text) 10%, transparent),
						0 0 0 6px transparent;
				}
				100% {
					box-shadow:
						0 0 0 1px color-mix(in srgb, var(--color-main-text) 10%, transparent),
						0 0 0 0 transparent;
				}
			}
			@media (prefers-reduced-motion: reduce) {
				.app-menu-entry__link.yoomail-app-icon-alert::after {
					animation: none;
				}
			}
		`
		document.head.appendChild(appIconStyle)
	}

	function setAlert(enabled) {
		ensureStyle()
		const link = topAppLink()
		if (link) {
			link.classList.toggle('yoomail-app-icon-alert', enabled)
		}
	}

	function normalizeUnreadByAccount(value) {
		if (!value || typeof value !== 'object' || Array.isArray(value)) {
			return {}
		}

		const normalized = {}
		for (const [key, rawCount] of Object.entries(value)) {
			const count = Number(rawCount)
			if (!Number.isFinite(count) || count <= 0) {
				continue
			}
			normalized[String(key)] = count
		}

		return normalized
	}

	function readAlert() {
		const stored = readJson(APP_ICON_ALERT_KEY)
		return {
			active: stored?.active === true,
			unreadByAccount: normalizeUnreadByAccount(stored?.unreadByAccount),
			updatedAt: Number(stored?.updatedAt || 0),
		}
	}

	function clear() {
		removeStorage(APP_ICON_ALERT_KEY)
		setAlert(false)
	}

	function applyFromStorage() {
		if (isYooMailPage()) {
			clear()
			return
		}

		setAlert(readAlert().active)
	}

	function updateUnread(accountId, unread) {
		if (!getSettings().topAppIconEnabled) {
			clear()
			return
		}

		const stored = readAlert()
		const unreadByAccount = Object.assign({}, stored.unreadByAccount)
		const id = accountId == null ? null : String(accountId)
		const count = Number(unread)

		if (id !== null && Number.isFinite(count)) {
			if (count > 0) {
				unreadByAccount[id] = count
			} else {
				delete unreadByAccount[id]
			}
		}

		const hasUnread = Object.keys(unreadByAccount).length > 0
		const active = stored.active && hasUnread
		if (!hasUnread) {
			clear()
			return
		}

		writeJson(APP_ICON_ALERT_KEY, {
			active,
			unreadByAccount,
			updatedAt: Date.now(),
		})
		setAlert(active)
	}

	function mark(accountId, unread) {
		const settings = getSettings()
		if (!settings.topAppIconEnabled) {
			clear()
			return
		}

		if (isYooMailPage()) {
			return
		}

		const stored = readAlert()
		const unreadByAccount = Object.assign({}, stored.unreadByAccount)
		const id = accountId == null ? null : String(accountId)
		const count = Number(unread)

		if (id === null || !Number.isFinite(count)) {
			// Legacy payload without stats: keep the marker on, but do not
			// invent an unread count.
			writeJson(APP_ICON_ALERT_KEY, {
				active: true,
				unreadByAccount,
				updatedAt: Date.now(),
			})
			setAlert(true)
			return
		}

		if (count > 0) {
			unreadByAccount[id] = count
		} else {
			delete unreadByAccount[id]
		}

		const hasUnread = Object.keys(unreadByAccount).length > 0
		if (!hasUnread) {
			clear()
			return
		}

		writeJson(APP_ICON_ALERT_KEY, {
			active: true,
			unreadByAccount,
			updatedAt: Date.now(),
		})
		setAlert(true)
	}

	function markForMessages(accountId, unread, messages) {
		if (!getSettings().topAppIconEnabled || isYooMailPage()) {
			return
		}

		if (claimTopAppIconMessages(messages).length === 0) {
			return
		}

		mark(accountId, unread)
	}

	function reconcileFromInitialState() {
		if (!getSettings().topAppIconEnabled) {
			clear()
			return
		}

		const initial = getInitialUnreadByAccount()
		if (initial === null || typeof initial !== 'object') {
			return
		}

		const stored = readAlert()
		const unreadByAccount = normalizeUnreadByAccount(initial)
		if (Object.keys(unreadByAccount).length === 0) {
			clear()
			return
		}

		writeJson(APP_ICON_ALERT_KEY, {
			active: stored.active,
			unreadByAccount,
			updatedAt: Date.now(),
		})
		setAlert(stored.active)
	}

	function watch() {
		if (appMenuObserver !== null || !document.body) {
			return
		}

		appMenuObserver = new MutationObserver(function() {
			applyFromStorage()
		})
		appMenuObserver.observe(document.body, {
			childList: true,
			subtree: true,
		})
	}

	function init() {
		watch()
		document.addEventListener('click', function(event) {
			if (event.target?.closest?.('.app-menu-entry__link[href*="/apps/yoomail"]')) {
				clear()
			}
		})
		reconcileFromInitialState()
		applyFromStorage()
	}

	function getStatus() {
		return readAlert()
	}

	return {
		init,
		applyFromStorage,
		updateUnread,
		mark,
		markForMessages,
		clear,
		getStatus,
	}
}
