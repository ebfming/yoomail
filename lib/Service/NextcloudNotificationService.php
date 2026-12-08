<?php

declare(strict_types=1);

/**
 * SPDX-FileCopyrightText: 2026 TigerSprite Team
 * SPDX-License-Identifier: AGPL-3.0-only
 */

namespace OCA\YooMail\Service;

use DateTime;
use OCA\YooMail\AppInfo\Application;
use OCA\YooMail\Db\Message;
use OCP\Notification\IManager;

/**
 * Creates and resolves YooMail notifications in the Nextcloud notification
 * center.
 *
 * The notification object id is "{mailboxId}:{uid}" so it can be resolved from
 * flag and delete events without relying on the local message row still being
 * present.
 *
 * @version b-2026.12.08
 */
class NextcloudNotificationService {
	public const SUBJECT_NEW_MAIL = 'new_mail';
	public const OBJECT_TYPE_MAIL = 'mail';

	public function __construct(
		private IManager $notificationManager,
		private NotificationSettingsService $notificationSettingsService,
	) {
	}

	public function isEnabledForUser(string $userId): bool {
		return $this->notificationSettingsService->isNextcloudNotificationEnabled($userId);
	}

	/**
	 * Create one notification for a newly received INBOX message.
	 */
	public function notifyNewMessage(string $userId, Message $message): void {
		if (!$this->notificationSettingsService->isNextcloudNotificationEnabled($userId)) {
			return;
		}

		$objectId = $this->buildObjectId($message->getMailboxId(), $message->getUid());
		if ($this->hasNotification($userId, $objectId)) {
			return;
		}

		$notification = $this->notificationManager->createNotification();
		$notification
			->setApp(Application::APP_ID)
			->setUser($userId)
			->setDateTime(new DateTime())
			->setObject(self::OBJECT_TYPE_MAIL, $objectId)
			->setSubject(self::SUBJECT_NEW_MAIL, [
				'mailboxId' => (string)$message->getMailboxId(),
				'messageId' => (string)$message->getId(),
			]);

		$this->notificationManager->notify($notification);
	}

	/**
	 * Remove the notification for a message that has been read or deleted.
	 */
	public function markMessageProcessed(string $userId, int $mailboxId, int $uid): void {
		if (!$this->notificationSettingsService->isNextcloudNotificationEnabled($userId)) {
			return;
		}

		$notification = $this->notificationManager->createNotification();
		$notification
			->setApp(Application::APP_ID)
			->setUser($userId)
			->setObject(self::OBJECT_TYPE_MAIL, $this->buildObjectId($mailboxId, $uid));

		$this->notificationManager->markProcessed($notification);
	}

	/**
	 * Remove all new-mail notifications for a user, e.g. when the channel is
	 * disabled.
	 */
	public function markAllNewMailProcessed(string $userId): void {
		$notification = $this->notificationManager->createNotification();
		$notification
			->setApp(Application::APP_ID)
			->setUser($userId)
			->setSubject(self::SUBJECT_NEW_MAIL);

		$this->notificationManager->markProcessed($notification);
	}

	private function hasNotification(string $userId, string $objectId): bool {
		$filter = $this->notificationManager->createNotification();
		$filter
			->setApp(Application::APP_ID)
			->setUser($userId)
			->setObject(self::OBJECT_TYPE_MAIL, $objectId);

		return $this->notificationManager->getCount($filter) > 0;
	}

	private function buildObjectId(int $mailboxId, int $uid): string {
		return $mailboxId . ':' . $uid;
	}
}
