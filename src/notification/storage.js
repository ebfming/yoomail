/**
 * SPDX-FileCopyrightText: 2026 TigerSprite Team
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export function readJson(key) {
	try {
		const value = window.localStorage.getItem(key)
		return value ? JSON.parse(value) : null
	} catch (error) {
		return null
	}
}

export function writeJson(key, value) {
	try {
		window.localStorage.setItem(key, JSON.stringify(value))
	} catch (error) {
	}
}

export function removeStorage(key) {
	try {
		window.localStorage.removeItem(key)
	} catch (error) {
	}
}
