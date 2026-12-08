/**
 * SPDX-FileCopyrightText: 2026 TigerSprite Team
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export function createToastChannel({ getSettings }) {
	const TOAST_DEDUP_MS = 15000
	let toastHost = null
	const visibleToasts = new Map()
	const recentMessageKeys = new Map()

	function ensureHost() {
		if (toastHost !== null || !document.body) {
			return toastHost
		}

		toastHost = document.createElement('div')
		toastHost.id = 'yoomail-global-notification-toast-host'
		toastHost.innerHTML = `
			<style>
				#yoomail-global-notification-toast-host {
					position: fixed;
					right: 20px;
					bottom: 20px;
					z-index: 99999;
					display: flex;
					flex-direction: column;
					gap: 12px;
					pointer-events: none;
				}
				.yoomail-global-notification-toast {
					position: relative;
					width: min(400px, calc(100vw - 32px));
					padding: 16px 18px 16px 20px;
					border: 1px solid var(--color-border);
					border-inline-start: 4px solid var(--color-primary-element);
					border-radius: var(--border-radius-large, 14px);
					background: var(--color-main-background);
					color: var(--color-main-text);
					text-align: left;
					box-shadow: 0 16px 44px rgba(0, 0, 0, 0.22);
					transform: translateY(12px);
					opacity: 0;
					transition: transform 160ms ease, opacity 160ms ease;
					pointer-events: auto;
					cursor: pointer;
					overflow: hidden;
				}
				.yoomail-global-notification-toast--visible {
					transform: translateY(0);
					opacity: 1;
				}
				.yoomail-global-notification-toast__title {
					color: var(--color-main-text);
					font-size: 15px;
					font-weight: 700;
					line-height: 1.35;
					margin-bottom: 6px;
				}
				.yoomail-global-notification-toast__close {
					position: absolute;
					top: 4px;
					right: 6px;
					border: none;
					background: transparent;
					color: var(--color-text-maxcontrast);
					font-size: 16px;
					line-height: 1;
					padding: 4px 7px;
					cursor: pointer;
					border-radius: var(--border-radius-small, 6px);
					z-index: 1;
				}
				.yoomail-global-notification-toast__close:hover {
					background: var(--color-background-hover);
					color: var(--color-main-text);
				}
				.yoomail-global-notification-toast__body {
					color: var(--color-main-text);
					font-size: 14px;
					line-height: 1.5;
				}
			</style>
		`
		document.body.appendChild(toastHost)

		return toastHost
	}

	function removeToast(toast) {
		toast.classList.remove('yoomail-global-notification-toast--visible')
		window.setTimeout(function() {
			toast.remove()
		}, 180)
		visibleToasts.delete(toast)
	}

	function show({ title, body, messageKeys = [], onClick }) {
		if (!getSettings().toastEnabled) {
			return
		}

		const now = Date.now()
		for (const [key, expiresAt] of recentMessageKeys.entries()) {
			if (expiresAt <= now) {
				recentMessageKeys.delete(key)
			}
		}

		const keys = messageKeys.filter(Boolean)
		if (keys.length > 0) {
			const freshKeys = keys.filter((key) => !(recentMessageKeys.get(key) > now))
			if (freshKeys.length === 0) {
				return
			}
			for (const key of keys) {
				recentMessageKeys.set(key, now + TOAST_DEDUP_MS)
			}
		}

		const host = ensureHost()
		if (host === null) {
			return
		}

		const toast = document.createElement('div')
		toast.className = 'yoomail-global-notification-toast'
		toast.innerHTML = `
			<button class="yoomail-global-notification-toast__close" type="button" aria-label="Close">&times;</button>
			<div class="yoomail-global-notification-toast__title"></div>
			<div class="yoomail-global-notification-toast__body"></div>
		`
		toast.querySelector('.yoomail-global-notification-toast__title').textContent = title
		toast.querySelector('.yoomail-global-notification-toast__body').textContent = body
		toast.addEventListener('click', function() {
			if (typeof onClick === 'function') {
				onClick()
			}
			removeToast(toast)
		})

		let autoHideTimer = null
		const dismissToast = function() {
			if (autoHideTimer !== null) {
				window.clearTimeout(autoHideTimer)
				autoHideTimer = null
			}
			removeToast(toast)
		}
		toast.querySelector('.yoomail-global-notification-toast__close').addEventListener('click', function(event) {
			event.stopPropagation()
			dismissToast()
		})

		visibleToasts.set(toast, new Set(messageKeys))
		host.appendChild(toast)
		window.setTimeout(function() {
			toast.classList.add('yoomail-global-notification-toast--visible')
		}, 10)
		autoHideTimer = window.setTimeout(dismissToast, 10000)
	}

	function closeByMessageKeys(messageKeys) {
		if (!Array.isArray(messageKeys) || messageKeys.length === 0) {
			return
		}

		const keys = new Set(messageKeys)
		for (const [toast, toastKeys] of visibleToasts.entries()) {
			if ([...toastKeys].some((key) => keys.has(key))) {
				removeToast(toast)
			}
		}
	}

	function closeAll() {
		for (const toast of visibleToasts.keys()) {
			removeToast(toast)
		}
	}

	return {
		show,
		closeByMessageKeys,
		closeAll,
	}
}
