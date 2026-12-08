<?php

declare(strict_types=1);

/**
 * SPDX-FileCopyrightText: 2019 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\YooMail\IMAP;

use JsonSerializable;
use ReturnTypeWillChange;

final class MailboxStats implements JsonSerializable {
	private int $total;
	private int $unread;

	public function __construct(int $total, int $unread) {
		$this->total = max(0, $total);
		// UNSEEN can never exceed the number of messages in a mailbox. Some
		// servers return an inconsistent value, so clamp it instead of showing
		// an impossible unread badge.
		$this->unread = max(0, min($unread, $this->total));
	}

	public function getTotal(): int {
		return $this->total;
	}

	public function getUnread(): int {
		return $this->unread;
	}

	#[\Override]
	#[ReturnTypeWillChange]
	public function jsonSerialize() {
		return [
			'total' => $this->total,
			'unread' => $this->unread,
		];
	}
}
