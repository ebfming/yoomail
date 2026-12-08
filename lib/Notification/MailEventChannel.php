<?php

declare(strict_types=1);

/**
 * SPDX-FileCopyrightText: 2026 TigerSprite Team
 * SPDX-License-Identifier: AGPL-3.0-only
 */

namespace OCA\YooMail\Notification;

use OCA\YooMail\Db\Message;

/**
 * A notification channel subscribes to normalized mail events.
 *
 * @version b-2026.12.08
 */
interface MailEventChannel {
	public function isEnabledForUser(string $userId): bool;

	public function onNewMail(string $userId, Message $message): void;

	public function onMailRead(string $userId, int $mailboxId, int $uid): void;

	public function onMailDeleted(string $userId, int $mailboxId, int $uid): void;

	public function onAllNewMailProcessed(string $userId): void;
}
