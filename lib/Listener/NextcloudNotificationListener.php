<?php

declare(strict_types=1);

/**
 * SPDX-FileCopyrightText: 2026 TigerSprite Team
 * SPDX-License-Identifier: AGPL-3.0-only
 */

namespace OCA\YooMail\Listener;

use OCA\YooMail\Events\NewMessagesSynchronized;
use OCA\YooMail\Notification\MailEventDispatcher;
use OCA\YooMail\Service\NotificationSettingsService;
use OCP\EventDispatcher\Event;
use OCP\EventDispatcher\IEventListener;
use OCP\Notification\IManager;
use Psr\Log\LoggerInterface;
use Throwable;

/**
 * Mirrors newly received INBOX messages into the Nextcloud notification center.
 *
 * @template-implements IEventListener<Event|NewMessagesSynchronized>
 * @version b-2026.12.08
 */
class NextcloudNotificationListener implements IEventListener {
	public function __construct(
		private NotificationSettingsService $notificationSettingsService,
		private MailEventDispatcher $mailEventDispatcher,
		private IManager $notificationManager,
		private LoggerInterface $logger,
	) {
	}

	#[\Override]
	public function handle(Event $event): void {
		if (!($event instanceof NewMessagesSynchronized)) {
			return;
		}

		$mailbox = $event->getMailbox();
		if (!$mailbox->isInbox() && !$mailbox->isSpecialUse('inbox')) {
			return;
		}

		$account = $event->getAccount();
		$userId = $account->getUserId();
		if (!$this->notificationSettingsService->isNextcloudNotificationEnabled($userId)) {
			return;
		}

		$messages = array_values(array_filter(
			$event->getMessages(),
			static fn ($message): bool => !$message->getFlagSeen()
		));
		if ($messages === []) {
			return;
		}

		$shouldFlush = $this->notificationManager->defer();
		try {
			try {
				$this->mailEventDispatcher->newMessages($userId, $messages);
			} catch (Throwable $e) {
				$this->logger->warning('Could not create Nextcloud new-mail notification', [
					'exception' => $e,
					'accountId' => $account->getId(),
					'mailboxId' => $mailbox->getId(),
				]);
			}
		} finally {
			if ($shouldFlush) {
				$this->notificationManager->flush();
			}
		}
	}
}
