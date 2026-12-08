<?php

declare(strict_types=1);

/**
 * SPDX-FileCopyrightText: 2026 TigerSprite Team
 * SPDX-License-Identifier: AGPL-3.0-only
 */

namespace OCA\YooMail\Listener;

use OCA\YooMail\Events\MessageDeletedEvent;
use OCA\YooMail\Events\MessageFlaggedEvent;
use OCA\YooMail\Notification\MailEventDispatcher;
use OCP\EventDispatcher\Event;
use OCP\EventDispatcher\IEventListener;
use Psr\Log\LoggerInterface;
use Throwable;

/**
 * Clears Nextcloud new-mail notifications when the mail is read or deleted.
 *
 * @template-implements IEventListener<Event|MessageFlaggedEvent|MessageDeletedEvent>
 * @version b-2026.12.08
 */
class NextcloudNotificationCleanupListener implements IEventListener {
	public function __construct(
		private MailEventDispatcher $mailEventDispatcher,
		private LoggerInterface $logger,
	) {
	}

	#[\Override]
	public function handle(Event $event): void {
		try {
			if ($event instanceof MessageFlaggedEvent) {
				if (!$event->isSet()) {
					return;
				}

				$flag = strtolower(ltrim($event->getFlag(), '\\$'));
				if ($flag !== 'seen') {
					return;
				}

				$this->mailEventDispatcher->messageRead(
					$event->getAccount()->getUserId(),
					$event->getMailbox()->getId(),
					$event->getUid(),
				);
				return;
			}

			if ($event instanceof MessageDeletedEvent) {
				$this->mailEventDispatcher->messageDeleted(
					$event->getAccount()->getUserId(),
					$event->getMailbox()->getId(),
					$event->getMessageId(),
				);
			}
		} catch (Throwable $e) {
			$this->logger->warning('Could not clear Nextcloud new-mail notification', [
				'exception' => $e,
			]);
		}
	}
}
