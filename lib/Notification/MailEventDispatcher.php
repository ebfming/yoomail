<?php

declare(strict_types=1);

/**
 * SPDX-FileCopyrightText: 2026 TigerSprite Team
 * SPDX-License-Identifier: AGPL-3.0-only
 */

namespace OCA\YooMail\Notification;

use OCA\YooMail\Db\Message;
use OCA\YooMail\Notification\Channel\NextcloudNotificationChannel;

/**
 * Fan-out point for mail events. Notification channels only receive normalized
 * events and never implement mail-state logic themselves.
 *
 * @version b-2026.12.08
 */
class MailEventDispatcher {
	public function __construct(
		private NextcloudNotificationChannel $nextcloudNotificationChannel,
	) {
	}

	public function isEnabledForUser(string $userId): bool {
		return $this->nextcloudNotificationChannel->isEnabledForUser($userId);
	}

	/**
	 * @param Message[] $messages
	 */
	public function newMessages(string $userId, array $messages): void {
		foreach ($messages as $message) {
			$this->nextcloudNotificationChannel->onNewMail($userId, $message);
		}
	}

	public function messageRead(string $userId, int $mailboxId, int $uid): void {
		$this->nextcloudNotificationChannel->onMailRead($userId, $mailboxId, $uid);
	}

	public function messageDeleted(string $userId, int $mailboxId, int $uid): void {
		$this->nextcloudNotificationChannel->onMailDeleted($userId, $mailboxId, $uid);
	}

	public function allNewMailProcessed(string $userId): void {
		$this->nextcloudNotificationChannel->onAllNewMailProcessed($userId);
	}
}
