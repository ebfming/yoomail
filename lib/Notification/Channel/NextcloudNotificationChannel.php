<?php

declare(strict_types=1);

/**
 * SPDX-FileCopyrightText: 2026 TigerSprite Team
 * SPDX-License-Identifier: AGPL-3.0-only
 */

namespace OCA\YooMail\Notification\Channel;

use OCA\YooMail\Db\Message;
use OCA\YooMail\Notification\MailEventChannel;
use OCA\YooMail\Service\NextcloudNotificationService;

/**
 * Mirrors mail events into the Nextcloud notification center.
 *
 * @version b-2026.12.08
 */
class NextcloudNotificationChannel implements MailEventChannel {
	public function __construct(
		private NextcloudNotificationService $notificationService,
	) {
	}

	#[\Override]
	public function isEnabledForUser(string $userId): bool {
		return $this->notificationService->isEnabledForUser($userId);
	}

	#[\Override]
	public function onNewMail(string $userId, Message $message): void {
		$this->notificationService->notifyNewMessage($userId, $message);
	}

	#[\Override]
	public function onMailRead(string $userId, int $mailboxId, int $uid): void {
		$this->notificationService->markMessageProcessed($userId, $mailboxId, $uid);
	}

	#[\Override]
	public function onMailDeleted(string $userId, int $mailboxId, int $uid): void {
		$this->notificationService->markMessageProcessed($userId, $mailboxId, $uid);
	}

	#[\Override]
	public function onAllNewMailProcessed(string $userId): void {
		$this->notificationService->markAllNewMailProcessed($userId);
	}
}
