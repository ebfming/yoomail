/**
 * SPDX-FileCopyrightText: 2026 TigerSprite Team
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	MAIL_EVENT,
	TAB_ID,
	claimNewMail,
	claimNewMailMessages,
	cleanupExpiredClaims,
	emitMailEvent,
	messageKeys,
	normalizeMessages,
} from './notification/mailEvents.js'
import { readJson, removeStorage, writeJson } from './notification/storage.js'
import { APP_ICON_ALERT_KEY, createTopIconChannel } from './notification/channels/topIcon.js'
import { createSoundChannel } from './notification/channels/sound.js'
import { createToastChannel } from './notification/channels/toast.js'
import { createNativeChannel } from './notification/channels/native.js'

const APP_ID = 'yoomail'
const LEADER_KEY = 'yoomail-global-notifier-leader'
const NOTIFICATION_KEY = 'yoomail-global-notifier-new-mail'
const STATE_KEY = 'yoomail-global-notifier-mail-state'
const SETTINGS_EVENT_KEY = 'yoomail-notification-settings-updated'
const LEASE_MS = 12000
const HEARTBEAT_MS = 4000
const CLAIM_TTL_MS = 20000
const SETTINGS_REFRESH_MS = 30000
const RECONNECT_DELAY_MS = 5000
const MAX_RECONNECT_DELAY_MS = 30000

const defaultSettings = {
	nativeNewMail: false,
	soundEnabled: true,
	toastEnabled: true,
	topAppIconEnabled: true,
	nextcloudNotificationEnabled: false,
	soundNewMail: true,
	soundSendSuccess: true,
	soundSendFail: true,
}

let settings = normalizeSettings(loadInitialState('notification-settings', {}))
let audioUrls = loadInitialState('notification-audio-urls', {}) || {}
let socket = null
let reconnectTimer = null
let reconnectAttempts = 0
let heartbeatTimer = null
let isStopped = false
const visibleNotifications = new Map()
const diagnostics = {
	tabId: TAB_ID,
	loadedAt: new Date().toISOString(),
	lastSettingsRefreshAt: null,
	lastTokenAt: null,
	lastSocketOpenAt: null,
	lastSocketMessageAt: null,
	lastBroadcastAt: null,
	lastToastAt: null,
	lastError: null,
}

const topIcon = createTopIconChannel({
	getSettings: () => settings,
	isYooMailPage,
	getInitialUnreadByAccount: () => loadInitialState('notification-unread-by-account', null),
})
const toast = createToastChannel({ getSettings: () => settings })
const native = createNativeChannel({ getSettings: () => settings })
const sound = createSoundChannel({
	getSettings: () => settings,
	getAudioUrls: () => audioUrls,
})

function setRuntimeHealth(state) {
	document.documentElement?.setAttribute('data-yoomail-site-runtime', state)
}

function setRuntimeDetail(key, value) {
	document.documentElement?.setAttribute(`data-yoomail-site-runtime-${key}`, String(value))
}

function toBoolean(value) {
	return value === true
		|| value === 1
		|| value === '1'
		|| value === 'true'
		|| value === 'yes'
		|| value === 'on'
}

function normalizeSettings(nextSettings) {
	const merged = Object.assign({}, defaultSettings, nextSettings || {})
	return Object.fromEntries(
		Object.entries(merged).map(([key, value]) => [key, toBoolean(value)]),
	)
}

function loadInitialState(key, fallback) {
	try {
		return window.OCP?.InitialState?.loadState?.(APP_ID, key, fallback) ?? fallback
	} catch (error) {
		return fallback
	}
}

function generateAppUrl(path) {
	return typeof window.OC?.generateUrl === 'function'
		? window.OC.generateUrl(path)
		: path
}

function isYooMailPage() {
	return window.location.pathname.startsWith(generateAppUrl(`/apps/${APP_ID}`))
}

function hasEnabledNewMailChannel() {
	return settings.nativeNewMail
		|| settings.toastEnabled
		|| settings.topAppIconEnabled
		|| (settings.soundEnabled && settings.soundNewMail)
}

function tOrFallback(text, replacements) {
	try {
		return window.t ? window.t(APP_ID, text, replacements) : text
	} catch (error) {
		return text
	}
}

function currentLeader() {
	return readJson(LEADER_KEY)
}

function writeLeaderLease() {
	writeJson(LEADER_KEY, {
		id: TAB_ID,
		visible: !document.hidden,
		socketOpen: socket !== null
			&& typeof WebSocket !== 'undefined'
			&& socket.readyState === WebSocket.OPEN,
		expiresAt: Date.now() + LEASE_MS,
	})
}

function shouldOwnLeaderLease() {
	const leader = currentLeader()
	return !leader
		|| leader.id === TAB_ID
		|| (!document.hidden && leader.visible !== true)
		|| !Number.isFinite(Number(leader.expiresAt))
		|| Number(leader.expiresAt) <= Date.now()
}

function ownsLeaderLease() {
	const leader = currentLeader()
	return leader?.id === TAB_ID && Number(leader.expiresAt) > Date.now()
}

function startHeartbeat() {
	if (heartbeatTimer !== null) {
		return
	}

	writeLeaderLease()
	heartbeatTimer = window.setInterval(function() {
		if (!hasEnabledNewMailChannel()) {
			releaseLeadership()
			return
		}

		writeLeaderLease()
		ensureSocket()
	}, HEARTBEAT_MS)
}

function stopHeartbeat() {
	if (heartbeatTimer === null) {
		return
	}

	window.clearInterval(heartbeatTimer)
	heartbeatTimer = null
}

function releaseLeadership() {
	if (ownsLeaderLease()) {
		removeStorage(LEADER_KEY)
	}

	stopHeartbeat()
	closeSocket()
}

function updateLeadership() {
	if (isStopped || !hasEnabledNewMailChannel()) {
		releaseLeadership()
		return
	}

	if (shouldOwnLeaderLease()) {
		startHeartbeat()
		ensureSocket()
		return
	}

	stopHeartbeat()
	closeSocket()
}

async function refreshSettings() {
	try {
		const response = await window.fetch(generateAppUrl(`/apps/${APP_ID}/api/settings/notifications`), {
			method: 'GET',
			headers: {
				Accept: 'application/json',
				'X-Requested-With': 'XMLHttpRequest',
				requesttoken: window.OC?.requestToken || '',
			},
			credentials: 'same-origin',
		})
		if (!response.ok) {
			setRuntimeHealth('settings-unavailable')
			return
		}

		settings = normalizeSettings(await response.json())
		diagnostics.lastSettingsRefreshAt = new Date().toISOString()
		setRuntimeHealth('settings-ready')
		if (!settings.topAppIconEnabled) {
			topIcon.clear()
		} else {
			topIcon.applyFromStorage()
		}
		updateLeadership()
	} catch (error) {
		diagnostics.lastError = `settings: ${error?.message || error}`
		setRuntimeHealth('settings-error')
	}
}

async function fetchRealtimeToken() {
	const response = await window.fetch(generateAppUrl(`/apps/${APP_ID}/api/realtime/token`), {
		method: 'POST',
		headers: {
			Accept: 'application/json',
			'X-Requested-With': 'XMLHttpRequest',
			requesttoken: window.OC?.requestToken || '',
		},
		credentials: 'same-origin',
	})
	if (!response.ok) {
		diagnostics.lastError = `token: HTTP ${response.status}`
		return null
	}

	diagnostics.lastTokenAt = new Date().toISOString()
	return response.json()
}

function closeSocket() {
	if (reconnectTimer !== null) {
		window.clearTimeout(reconnectTimer)
		reconnectTimer = null
	}

	if (socket !== null) {
		socket.onopen = null
		socket.onmessage = null
		socket.onclose = null
		socket.onerror = null
		socket.close()
		socket = null
	}
}

function scheduleReconnect() {
	if (isStopped || !ownsLeaderLease() || !hasEnabledNewMailChannel() || reconnectTimer !== null) {
		return
	}

	const delay = Math.min(MAX_RECONNECT_DELAY_MS, RECONNECT_DELAY_MS * (reconnectAttempts + 1))
	reconnectAttempts += 1
	reconnectTimer = window.setTimeout(function() {
		reconnectTimer = null
		ensureSocket()
	}, delay)
}

async function ensureSocket() {
	if (!ownsLeaderLease() || !hasEnabledNewMailChannel()) {
		return
	}

	if (socket !== null && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
		return
	}

	try {
		const auth = await fetchRealtimeToken()
		if (!auth?.token || !auth?.wsUrl || !ownsLeaderLease()) {
			return
		}

		const nextSocket = new WebSocket(auth.wsUrl)
		socket = nextSocket
		nextSocket.onopen = function() {
			reconnectAttempts = 0
			diagnostics.lastSocketOpenAt = new Date().toISOString()
			setRuntimeHealth('socket-open')
			nextSocket.send(JSON.stringify({
				type: 'auth',
				token: auth.token,
			}))
		}
		nextSocket.onmessage = function(event) {
			handleSocketMessage(event.data)
		}
		nextSocket.onclose = function() {
			if (socket === nextSocket) {
				socket = null
			}
			scheduleReconnect()
		}
		nextSocket.onerror = function() {
			nextSocket.close()
		}
	} catch (error) {
		diagnostics.lastError = `socket: ${error?.message || error}`
		setRuntimeHealth('socket-error')
		scheduleReconnect()
	}
}

function handleSocketMessage(data) {
	let message = null
	try {
		message = JSON.parse(data)
	} catch (error) {
		diagnostics.lastError = `message: ${error?.message || error}`
		return
	}

	diagnostics.lastSocketMessageAt = new Date().toISOString()
	setRuntimeHealth('socket-message')
	setRuntimeDetail('type', message?.type || 'unknown')
	setRuntimeDetail('sync', message?.sync || 'unknown')
	if (message?.type !== 'sync-done' || message.sync !== 'ok') {
		setRuntimeHealth('ignored-event')
		return
	}

	handleRealtimePayload(message)
}

function handleRealtimePayload(message) {
	const payload = message?.realtimePayload
	if (!payload) {
		setRuntimeHealth('ignored-no-payload')
		return
	}

	setRuntimeDetail('role', payload.mailboxRole || 'unknown')
	if (payload.mailboxRole && payload.mailboxRole !== 'inbox') {
		setRuntimeHealth('ignored-role')
		return
	}

	const unread = Number(payload.stats?.unread)
	const hasUnread = payload.mailboxRole === 'inbox' && Number.isFinite(unread)
	if (hasUnread) {
		topIcon.updateUnread(message.accountId, unread)
	}

	const messages = normalizeMessages(payload.newMessages, message)
	const stateKeys = collectStateKeys(payload, message)
	if (stateKeys.length > 0) {
		closeSurfacesByKeys(stateKeys)
		broadcastMailState(stateKeys)
	}

	const claimedMessages = notifyNewMail(messages, {
		source: 'realtime',
		accountId: message.accountId,
		unread: hasUnread ? unread : undefined,
	})
	setRuntimeDetail('new-messages', claimedMessages.length)
	if (claimedMessages.length === 0) {
		setRuntimeHealth(messages.length === 0 ? 'ignored-empty' : 'ignored-duplicate')
		return
	}

	setRuntimeHealth('new-mail')
	broadcastNewMail(claimedMessages, message.accountId, hasUnread ? unread : undefined)
}

function collectStateKeys(payload, message) {
	const keys = []

	for (const changed of payload.changedMessages ?? []) {
		if (changed?.flags?.seen) {
			keys.push(...messageKeys(changed))
		}
	}

	for (const vanishedId of payload.vanishedMessages ?? []) {
		keys.push(...messageKeys({
			mailboxId: message.mailboxId,
			databaseId: vanishedId,
		}))
	}

	return [...new Set(keys.filter(Boolean))]
}

function notifyNewMail(messages, options = {}) {
	const normalized = normalizeMessages(messages, {
		accountId: options.accountId,
		mailboxId: options.mailboxId,
	})
	if (normalized.length === 0) {
		return []
	}

	if (options.source === 'page' && !ownsLeaderLease()) {
		const leader = currentLeader()
		const leaderActive = Number(leader?.expiresAt || 0) > Date.now()
		if (leaderActive && leader?.socketOpen === true) {
			return []
		}
	}

	const claimed = options.skipClaim
		? normalized
		: claimNewMailMessages(normalized)
	if (claimed.length === 0) {
		return []
	}

	if (options.source !== 'broadcast') {
		topIcon.markForMessages(options.accountId, options.unread, claimed)
	}

	emitMailEvent(MAIL_EVENT.NEW_MAIL, {
		messages: claimed,
		accountId: options.accountId,
		unread: options.unread,
		broadcast: options.broadcast === true,
	})
	dispatchNewMail(claimed, options.broadcast === true)

	return claimed
}

function dispatchNewMail(messages, broadcast) {
	const first = messages[0]
	const sender = first?.from?.[0]?.label || first?.from?.[0]?.email || tOrFallback('Unknown sender')
	const subject = first?.subject || tOrFallback('(No subject)')
	const messageCount = messages.length
	const title = messageCount > 1
		? tOrFallback('You have {count} new emails', { count: messageCount })
		: tOrFallback('New mail from {sender}', { sender })
	const body = messageCount > 1 ? subject : `${sender} · ${subject}`
	const openMessage = function() {
		const mailboxId = Number(first?.mailboxId)
		const messageId = Number(first?.databaseId)
		if (Number.isFinite(mailboxId) && Number.isFinite(messageId)) {
			window.location.href = generateAppUrl(`/apps/${APP_ID}/box/${mailboxId}/thread/${messageId}`)
		}
	}
	const keys = messages.reduce((all, message) => all.concat(messageKeys(message)), [])

	toast.show({ title, body, messageKeys: keys, onClick: openMessage })
	if (!broadcast) {
		native.show({ title, body, messageKeys: keys, onClick: openMessage })
		sound.playNewMail()
	}
}

function notifySendSuccess(subject) {
	const body = subject || tOrFallback('Your message was sent successfully')
	toast.show({
		title: tOrFallback('Message sent'),
		body,
		messageKeys: [],
	})
	sound.playSendSuccess()
}

function notifySendFail(subject) {
	const body = subject || tOrFallback('YooMail could not send this message')
	toast.show({
		title: tOrFallback('Message sending failed'),
		body,
		messageKeys: [],
	})
	sound.playSendFail()
}

function closeSurfacesByKeys(keys) {
	toast.closeByMessageKeys(keys)
	native.closeByMessageKeys(keys)
}

function notifyMailState({ keys = [], accountId, unread } = {}) {
	if (Number.isFinite(Number(unread)) && accountId != null) {
		topIcon.updateUnread(accountId, unread)
	}

	if (!Array.isArray(keys) || keys.length === 0) {
		return
	}

	closeSurfacesByKeys(keys)
	broadcastMailState(keys)
}

function broadcastMailState(keys) {
	if (!Array.isArray(keys) || keys.length === 0) {
		return
	}

	writeJson(STATE_KEY, {
		keys,
		createdAt: Date.now(),
	})
	window.setTimeout(function() {
		removeStorage(STATE_KEY)
	}, 1000)
}

function handleMailStateBroadcast(payload) {
	if (!payload?.keys || !Array.isArray(payload.keys)) {
		return
	}

	if (Number(payload.createdAt || 0) + CLAIM_TTL_MS < Date.now()) {
		return
	}

	closeSurfacesByKeys(payload.keys)
}

function hashString(value) {
	let hash = 0
	for (let index = 0; index < value.length; index++) {
		hash = ((hash << 5) - hash) + value.charCodeAt(index)
		hash |= 0
	}

	return Math.abs(hash).toString(36)
}

function notificationKey(messages) {
	const ids = messages.map(function(message) {
		const mailboxId = message?.mailboxId ?? 'mailbox'
		return `${mailboxId}:${message?.databaseId ?? message?.messageId ?? message?.uid ?? ''}`
	}).sort()

	return hashString(ids.join('|'))
}

function rememberVisibleNotification(key) {
	const now = Date.now()
	for (const [itemKey, expiresAt] of visibleNotifications.entries()) {
		if (expiresAt <= now) {
			visibleNotifications.delete(itemKey)
		}
	}

	if (visibleNotifications.get(key) > now) {
		return false
	}

	visibleNotifications.set(key, now + CLAIM_TTL_MS)
	return true
}

function broadcastNewMail(messages, accountId, unread) {
	diagnostics.lastBroadcastAt = new Date().toISOString()
	writeJson(NOTIFICATION_KEY, {
		key: notificationKey(messages),
		messages,
		accountId,
		unread,
		createdAt: Date.now(),
	})
	window.setTimeout(function() {
		removeStorage(NOTIFICATION_KEY)
	}, 1000)
}

function handleBroadcastNewMail(payload) {
	if (!payload?.key || !Array.isArray(payload.messages)) {
		return
	}

	if (Number(payload.createdAt || 0) + CLAIM_TTL_MS < Date.now()) {
		return
	}

	if (!rememberVisibleNotification(payload.key)) {
		return
	}

	topIcon.applyFromStorage()
	notifyNewMail(payload.messages, {
		source: 'broadcast',
		accountId: payload.accountId,
		unread: payload.unread,
		broadcast: true,
		skipClaim: true,
	})
}

function applyLocalSettings(nextSettings) {
	settings = normalizeSettings(Object.assign({}, settings, nextSettings || {}))
	if (settings.topAppIconEnabled) {
		topIcon.applyFromStorage()
	} else {
		topIcon.clear()
	}
	updateLeadership()
}

function init() {
	if (window.OCA?.YooMailGlobalNotifier?.initialized) {
		return
	}

	window.OCA = window.OCA || {}
	window.OCA.YooMailGlobalNotifier = {
		initialized: true,
		claimNewMail,
		claimNewMailMessages,
		notifyNewMail,
		notifyMailState,
		notifySendSuccess,
		notifySendFail,
		getStatus: function() {
			return Object.assign({}, diagnostics, {
				settings,
				hasEnabledNewMailChannel: hasEnabledNewMailChannel(),
				leader: currentLeader(),
				ownsLeader: ownsLeaderLease(),
				leaderSocketOpen: currentLeader()?.socketOpen === true,
				socketReadyState: socket?.readyState ?? null,
				documentHidden: document.hidden,
				topAppIconAlert: topIcon.getStatus(),
			})
		},
		testToast: function() {
			toast.show({
				title: 'YooMail notification test',
				body: 'YooMail notification test',
				messageKeys: [],
			})
		},
	}

	window.addEventListener('storage', function(event) {
		if (event.key === LEADER_KEY) {
			updateLeadership()
			return
		}

		if (event.key === NOTIFICATION_KEY && event.newValue) {
			try {
				handleBroadcastNewMail(JSON.parse(event.newValue))
			} catch (error) {
			}
			return
		}

		if (event.key === STATE_KEY && event.newValue) {
			try {
				handleMailStateBroadcast(JSON.parse(event.newValue))
			} catch (error) {
			}
			return
		}

		if (event.key === APP_ICON_ALERT_KEY) {
			topIcon.applyFromStorage()
			return
		}

		if (event.key !== SETTINGS_EVENT_KEY || !event.newValue) {
			return
		}

		try {
			const payload = JSON.parse(event.newValue)
			applyLocalSettings(payload?.settings)
		} catch (error) {
		}
	})
	window.addEventListener('pagehide', function() {
		isStopped = true
		releaseLeadership()
	})
	document.addEventListener('visibilitychange', updateLeadership)

	cleanupExpiredClaims()
	topIcon.init()
	refreshSettings()
	window.setInterval(refreshSettings, SETTINGS_REFRESH_MS)
	updateLeadership()
}

init()
