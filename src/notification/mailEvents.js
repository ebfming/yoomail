/**
 * SPDX-FileCopyrightText: 2026 TigerSprite Team
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { readJson, removeStorage, writeJson } from './storage.js'

export const MAIL_EVENT = Object.freeze({
	NEW_MAIL: 'new-mail',
	MAIL_READ: 'mail-read',
	MAIL_DELETED: 'mail-deleted',
	SEND_SUCCESS: 'send-success',
	SEND_FAIL: 'send-fail',
})

export const TAB_ID = `${Date.now()}-${Math.random().toString(36).slice(2)}`
export const CLAIM_PREFIX = 'yoomail-global-notifier-claim:'
export const MESSAGE_CLAIM_TTL_MS = 24 * 60 * 60 * 1000

const memoryClaims = new Map()
const listeners = new Set()

export function onMailEvent(handler) {
	listeners.add(handler)
	return function unsubscribe() {
		listeners.delete(handler)
	}
}

export function emitMailEvent(type, payload) {
	for (const handler of listeners) {
		try {
			handler(type, payload)
		} catch (error) {
		}
	}
}

export function normalizeMessages(messages, meta = {}) {
	if (!Array.isArray(messages)) {
		return []
	}

	return messages
		.filter((item) => item && typeof item === 'object')
		.map((item) => Object.assign({}, item, {
			accountId: item.accountId ?? meta.accountId,
			mailboxId: item.mailboxId ?? meta.mailboxId,
		}))
}

/**
 * Stable identity used by notification dedup and toast/native dismissal.
 *
 * Prefer the RFC Message-ID because it is stable across realtime payloads,
 * mailbox sync responses and tabs.
 */
export function messageKeys(message) {
	const keys = []
	if (message?.messageId) {
		keys.push(`mid:${message.messageId}`)
	}

	const mailboxId = message?.mailboxId ?? 'mailbox'
	if (message?.databaseId) {
		keys.push(`${mailboxId}:${message.databaseId}`)
	}
	if (message?.uid) {
		keys.push(`${mailboxId}:${message.uid}`)
	}

	return keys
}

export function messageKey(message) {
	return messageKeys(message)[0] || ''
}

function claimMessageKey(key, now, ttl) {
	const memoryExpiresAt = memoryClaims.get(key)
	if (memoryExpiresAt && memoryExpiresAt > now) {
		return false
	}

	const stored = readJson(key)
	if (stored?.expiresAt && Number(stored.expiresAt) > now) {
		memoryClaims.set(key, Number(stored.expiresAt))
		return false
	}

	if (stored) {
		removeStorage(key)
	}

	const expiresAt = now + ttl
	memoryClaims.set(key, expiresAt)
	writeJson(key, {
		tabId: TAB_ID,
		expiresAt,
	})

	return true
}

/**
 * Claim messages for a specific purpose (notification or app icon marker).
 *
 * Deduplication is per message rather than per batch: the same mail can be
 * seen again in a different batch (WebSocket sync-done, mailbox sync response,
 * or another tab), and only the first batch should notify the user.
 */
export function claimMessages(messages, prefix, ttl = MESSAGE_CLAIM_TTL_MS) {
	if (!Array.isArray(messages) || messages.length === 0) {
		return []
	}

	const now = Date.now()
	for (const [key, expiresAt] of memoryClaims.entries()) {
		if (expiresAt <= now) {
			memoryClaims.delete(key)
		}
	}

	return messages.filter((message) => {
		if (!message || typeof message !== 'object') {
			return false
		}

		const key = messageKey(message)
		if (key === '') {
			// Without a stable identifier we cannot deduplicate; still notify.
			return true
		}

		return claimMessageKey(`${prefix}${key}`, now, ttl)
	})
}

export function claimNewMailMessages(messages) {
	return claimMessages(messages, `${CLAIM_PREFIX}message:`)
}

export function claimTopAppIconMessages(messages) {
	return claimMessages(messages, `${CLAIM_PREFIX}app-icon:`)
}

export function claimNewMail(messages) {
	return claimNewMailMessages(messages).length > 0
}

export function cleanupExpiredClaims() {
	const now = Date.now()

	try {
		for (let index = window.localStorage.length - 1; index >= 0; index--) {
			const key = window.localStorage.key(index)
			if (!key || !key.startsWith(CLAIM_PREFIX)) {
				continue
			}

			const stored = readJson(key)
			if (!stored?.expiresAt || Number(stored.expiresAt) <= now) {
				removeStorage(key)
			}
		}
	} catch (error) {
	}
}
