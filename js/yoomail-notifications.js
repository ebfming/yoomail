/**
 * SPDX-FileCopyrightText: 2026 TigerSprite Team
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * YooMail page event source.
 *
 * This file no longer renders sounds, toasts, or native notifications. It only
 * detects mail/send events in the page and forwards them to the shared
 * notification runtime, where each channel is implemented independently.
 */
(function() {
	'use strict'

	function appApi() {
		return window.OCA?.YooMailGlobalNotifier || null
	}

	function getStore() {
		return window.OCA?.YooMailRealtime?.getMainStore?.() || null
	}

	function accountIdForMailbox(mailboxId) {
		const id = Number(mailboxId)
		if (!Number.isFinite(id)) {
			return undefined
		}

		return getStore()?.getMailbox?.(id)?.accountId
	}

	function isInboxMessage(message) {
		const mailboxId = Number(message?.mailboxId)
		if (!Number.isFinite(mailboxId)) {
			return false
		}

		return getStore()?.getMailbox?.(mailboxId)?.specialRole === 'inbox'
	}

	function handleNewMail(detail) {
		const messages = Array.isArray(detail?.messages) ? detail.messages : []
		const inboxMessages = messages.filter(isInboxMessage)
		if (inboxMessages.length === 0) {
			return
		}

		const mailboxId = Number(detail?.mailboxId ?? inboxMessages[0]?.mailboxId)
		const accountId = detail?.accountId ?? accountIdForMailbox(mailboxId)
		appApi()?.notifyNewMail?.(inboxMessages, {
			source: 'page',
			accountId,
			mailboxId,
		})
	}

	function parseRequestBody(body) {
		if (body && typeof FormData !== 'undefined' && body instanceof FormData) {
			return Object.fromEntries(body.entries())
		}

		if (body && typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
			return Object.fromEntries(body.entries())
		}

		if (body && typeof body === 'object') {
			return body
		}

		if (typeof body !== 'string') {
			return null
		}

		try {
			return JSON.parse(body)
		} catch (error) {
			return null
		}
	}

	function readRequestSubject(body) {
		const parsedBody = parseRequestBody(body)
		return parsedBody?.subject || parsedBody?.data?.subject || ''
	}

	function detectTrackedRequest(method, url, body) {
		const normalizedMethod = String(method || 'GET').toUpperCase()
		const normalizedUrl = String(url || '')
		const subject = readRequestSubject(body)

		if (normalizedMethod === 'POST' && (
			/\/apps\/yoomail\/api\/messages(?:\?|$)/.test(normalizedUrl)
			|| /\/(?:ocs\/v\d+\.php\/)?apps\/(?:yoomail|mail)\/(?:api\/v\d+\/)?message\/send(?:\?|$)/.test(normalizedUrl)
		)) {
			return {
				type: 'send',
				subject,
			}
		}

		if (normalizedMethod === 'POST' && /\/apps\/yoomail\/api\/outbox\/\d+(?:\?|$)/.test(normalizedUrl)) {
			return {
				type: 'outbox-send',
				subject,
			}
		}

		const syncMatch = normalizedUrl.match(/\/apps\/yoomail\/api\/mailboxes\/(\d+)\/sync(?:\?|$)/)
		if (normalizedMethod === 'POST' && syncMatch) {
			const parsedBody = parseRequestBody(body)
			return {
				type: 'mail-sync',
				mailboxId: Number(syncMatch[1]),
				init: parsedBody?.init === true,
			}
		}

		return null
	}

	function readNewMessagesFromPayload(payload) {
		return Array.isArray(payload?.newMessages)
			? payload.newMessages
			: Array.isArray(payload?.data?.newMessages)
				? payload.data.newMessages
				: []
	}

	function messageKeys(message, mailboxId) {
		const keys = []
		const resolvedMailboxId = message?.mailboxId ?? mailboxId ?? 'mailbox'
		if (message?.messageId) {
			keys.push(`mid:${message.messageId}`)
		}
		if (message?.databaseId) {
			keys.push(`${resolvedMailboxId}:${message.databaseId}`)
		}
		if (message?.uid) {
			keys.push(`${resolvedMailboxId}:${message.uid}`)
		}
		return keys
	}

	function collectStateKeys(payload, mailboxId) {
		const changed = Array.isArray(payload?.changedMessages) ? payload.changedMessages : []
		const vanished = Array.isArray(payload?.vanishedMessages) ? payload.vanishedMessages : []
		const keys = []

		for (const message of changed) {
			if (message?.flags?.seen) {
				keys.push(...messageKeys(message, mailboxId))
			}
		}

		for (const id of vanished) {
			keys.push(`${mailboxId}:${id}`)
		}

		return [...new Set(keys.filter(Boolean))]
	}

	function reportTrackedResult(meta, status, payload) {
		if (!meta) {
			return
		}

		if (meta.type === 'mail-sync' && status === 200) {
			// An initial sync can return the whole mailbox as "new" relative
			// to the empty client cache. Those are old messages, not new mail.
			if (meta.init) {
				return
			}

			const messages = readNewMessagesFromPayload(payload)
			if (messages.length > 0 && messages.some(isInboxMessage)) {
				handleNewMail({
					messages,
					mailboxId: meta.mailboxId,
					accountId: accountIdForMailbox(meta.mailboxId),
				})
			}

			const stateKeys = collectStateKeys(payload, meta.mailboxId)
			if (stateKeys.length > 0) {
				appApi()?.notifyMailState?.({
					keys: stateKeys,
					accountId: accountIdForMailbox(meta.mailboxId),
					unread: payload?.stats?.unread ?? payload?.data?.stats?.unread,
				})
			}
			return
		}

		if ((meta.type === 'send' || meta.type === 'outbox-send') && (status === 200 || status === 202)) {
			appApi()?.notifySendSuccess?.(meta.subject)
			return
		}

		if ((meta.type === 'send' || meta.type === 'outbox-send') && status >= 400) {
			appApi()?.notifySendFail?.(meta.subject)
		}
	}

	function patchFetch() {
		if (typeof window.fetch !== 'function' || window.fetch.__yoomailNotificationsPatched) {
			return
		}

		const originalFetch = window.fetch.bind(window)
		window.fetch = function(input, init) {
			const url = typeof input === 'string' ? input : input?.url
			const method = init?.method || input?.method || 'GET'
			const meta = detectTrackedRequest(method, url, init?.body)

			return originalFetch(input, init).then(function(response) {
				if (meta?.type === 'mail-sync') {
					response.clone().json().then(function(payload) {
						reportTrackedResult(meta, response.status, payload)
					}).catch(function() {})
				} else {
					reportTrackedResult(meta, response.status)
				}
				return response
			}).catch(function(error) {
				if (meta) {
					appApi()?.notifySendFail?.(meta.subject)
				}
				throw error
			})
		}
		window.fetch.__yoomailNotificationsPatched = true
	}

	function patchXhr() {
		if (window.XMLHttpRequest.prototype.__yoomailNotificationsPatched) {
			return
		}

		const originalOpen = window.XMLHttpRequest.prototype.open
		const originalSend = window.XMLHttpRequest.prototype.send

		window.XMLHttpRequest.prototype.open = function(method, url) {
			this.__yoomailNotificationMethod = method
			this.__yoomailNotificationUrl = url
			return originalOpen.apply(this, arguments)
		}

		window.XMLHttpRequest.prototype.send = function(body) {
			this.__yoomailNotificationMeta = detectTrackedRequest(
				this.__yoomailNotificationMethod,
				this.__yoomailNotificationUrl,
				body
			)

			this.addEventListener('loadend', function() {
				let payload = null
				if (this.__yoomailNotificationMeta?.type === 'mail-sync' && typeof this.responseText === 'string' && this.responseText !== '') {
					try {
						payload = JSON.parse(this.responseText)
					} catch (error) {
						payload = null
					}
				}
				reportTrackedResult(this.__yoomailNotificationMeta, this.status, payload)
			})

			return originalSend.apply(this, arguments)
		}

		window.XMLHttpRequest.prototype.__yoomailNotificationsPatched = true
	}

	function init() {
		window.addEventListener('yoomail:new-mail', function(event) {
			handleNewMail(event.detail)
		})
		patchFetch()
		patchXhr()
	}

	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', init, { once: true })
	} else {
		init()
	}
})()
