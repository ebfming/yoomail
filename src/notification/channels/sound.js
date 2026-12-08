/**
 * SPDX-FileCopyrightText: 2026 TigerSprite Team
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export function createSoundChannel({ getSettings, getAudioUrls }) {
	const audioCache = {}

	function play(kind) {
		const settings = getSettings()
		if (!settings.soundEnabled) {
			return
		}

		if (kind === 'newMail' && !settings.soundNewMail) {
			return
		}
		if (kind === 'sendSuccess' && !settings.soundSendSuccess) {
			return
		}
		if (kind === 'sendFail' && !settings.soundSendFail) {
			return
		}

		const url = getAudioUrls()?.[kind]
		if (!url) {
			return
		}

		if (!audioCache[kind]) {
			audioCache[kind] = new Audio(url)
			audioCache[kind].preload = 'auto'
		}

		const audio = audioCache[kind].cloneNode()
		const result = audio.play()
		if (result && typeof result.catch === 'function') {
			result.catch(function() {})
		}
	}

	return {
		playNewMail() {
			play('newMail')
		},
		playSendSuccess() {
			play('sendSuccess')
		},
		playSendFail() {
			play('sendFail')
		},
	}
}
