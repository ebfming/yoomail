<?php

declare(strict_types=1);

/**
 * SPDX-FileCopyrightText: 2017 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 */

namespace OCA\YooMail\IMAP;

use Horde_Imap_Client;
use Horde_Imap_Client_Exception;
use Horde_Imap_Client_Socket;
use OCA\YooMail\Account;
use OCA\YooMail\Exception\ServiceException;
use OCA\YooMail\Folder;
use Psr\Log\LoggerInterface;
use function array_filter;
use function array_map;
use function in_array;
use function reset;

class FolderMapper {

	/** @var LoggerInterface */
	private $logger;

	public function __construct(LoggerInterface $logger) {
		$this->logger = $logger;
	}
	/**
	 * This is a temporary workaround for when the sieve folder is a subfolder of
	 * INBOX. Once "#386 Subfolders and Dovecot" has been resolved, we can go back
	 * to just comparing to 'dovecot.sieve'.
	 */
	private const DOVECOT_SIEVE_FOLDERS = [
		'dovecot.sieve',
		'INBOX.dovecot.sieve'
	];

	/**
	 * @param Account $account
	 * @param Horde_Imap_Client_Socket $client
	 * @param string $pattern
	 *
	 * @return Folder[]
	 * @throws Horde_Imap_Client_Exception
	 */
	public function getFolders(Account $account, Horde_Imap_Client_Socket $client,
		string $pattern = '*'): array {
		$mailboxes = $client->listMailboxes($pattern, Horde_Imap_Client::MBOX_ALL_SUBSCRIBED, [
			'delimiter' => true,
			'attributes' => true,
			'special_use' => true,
		]);
		$toPersist = array_filter($mailboxes, function (array $mailbox) {
			$attributes = array_flip(array_map('strtolower', $mailbox['attributes']));
			if (isset($attributes['\\nonexistent'])) {
				// Ignore mailbox that does not exist, similar to \Horde_Imap_Client::MBOX_SUBSCRIBED_EXISTS mode
				return false;
			}
			// This is a special folder that must not be shown
			return !in_array($mailbox['mailbox']->utf8, self::DOVECOT_SIEVE_FOLDERS, true);
		});
		return array_map(static fn (array $mailbox) => new Folder(
			$mailbox['mailbox'],
			$mailbox['attributes'],
			$mailbox['delimiter'],
			null,
		), $toPersist);
	}

	/**
	 * Verify a mailbox using an exact LIST request.
	 *
	 * The all-mailboxes listing may temporarily retain a deleted subscribed
	 * mailbox on some IMAP servers. An exact lookup is used before removing a
	 * local mailbox record during an explicitly requested refresh.
	 *
	 * @throws Horde_Imap_Client_Exception
	 */
	public function exists(Horde_Imap_Client_Socket $client, string $mailbox): bool {
		$listed = $client->listMailboxes($mailbox, Horde_Imap_Client::MBOX_ALL, [
			'attributes' => true,
		]);

		foreach ($listed as $folder) {
			$attributes = array_map('strtolower', $folder['attributes'] ?? []);
			if (!in_array('\\nonexistent', $attributes, true)) {
				return true;
			}
		}

		return false;
	}

	public function createFolder(Horde_Imap_Client_Socket $client, string $name, array $specialUse = []): Folder {
		$client->createMailbox($name, [
			'special_use' => $specialUse,
		]);

		$list = $client->listMailboxes($name, Horde_Imap_Client::MBOX_ALL_SUBSCRIBED, [
			'delimiter' => true,
			'attributes' => true,
			'special_use' => true,
			'status' => Horde_Imap_Client::STATUS_ALL,
		]);
		$mb = reset($list);

		if ($mb === null) {
			throw new ServiceException('Created mailbox does not exist');
		}

		return new Folder(
			$mb['mailbox'],
			$mb['attributes'],
			$mb['delimiter'],
			$mb['status'],
		);
	}

	/**
	 * @param Folder[] $folders
	 */
	public function fetchFolderAcls(array $folders,
		Horde_Imap_Client_Socket $client): void {
		$hasAcls = $client->capability->query('ACL');

		foreach ($folders as $folder) {
			$acls = null;
			if ($hasAcls && !in_array('\\noselect', array_map('strtolower', $folder->getAttributes()), true)) {
				try {
					$acls = (string)$client->getMyACLRights($folder->getMailbox());
				} catch (Horde_Imap_Client_Exception $e) {
					// FolderMapper::getFolders may return mailboxes that could not be accessed.
					$this->logger->debug('Unable to fetch acls for mailbox ' . $folder->getMailbox(), [
						'exception' => $e,
					]);
				}
			}
			$folder->setMyAcls($acls);
		}
	}

	public function getFolderStatus(Horde_Imap_Client_Socket $client, string $mailbox): ?MailboxStats {
		try {
			$status = $client->status($mailbox, Horde_Imap_Client::STATUS_MESSAGES | Horde_Imap_Client::STATUS_UNSEEN);
			if (isset($status['messages'], $status['unseen'])) {
				$total = (int)$status['messages'];
				$unseen = (int)$status['unseen'];

				// Some servers (observed with Tencent ExMail/QQ Mail) return
				// an impossible STATUS UNSEEN that is larger than the mailbox
				// size, e.g. messages=0, unseen=1. Different sync paths then
				// alternate between the server value and the local database,
				// making unread badges flicker. Ask the server for the actual
				// unseen UIDs and clamp as a last resort.
				if ($unseen > $total) {
					$unseen = $this->countUnseenMessages($client, $mailbox, $total, $unseen);
				}

				return new MailboxStats($total, $unseen);
			}
		} catch (Horde_Imap_Client_Exception $e) {
			$this->logger->debug('Unable to fetch status for mailbox ' . $mailbox, [
				'exception' => $e,
			]);
		}
		return null;
	}

	/**
	 * Re-count unseen messages when the server reports an impossible value.
	 *
	 * @param Horde_Imap_Client_Socket $client
	 * @param string $mailbox
	 * @param int $total
	 * @param int $reportedUnseen
	 * @return int
	 */
	private function countUnseenMessages(Horde_Imap_Client_Socket $client, string $mailbox, int $total, int $reportedUnseen): int {
		try {
			$query = new \Horde_Imap_Client_Search_Query();
			$query->flag('unseen', true);
			$result = $client->search($mailbox, $query, [
				'results' => [
					Horde_Imap_Client::SEARCH_RESULTS_COUNT,
				],
			]);

			if (isset($result['count'])) {
				return min((int)$result['count'], $total);
			}
		} catch (Horde_Imap_Client_Exception $e) {
			$this->logger->debug('Unable to verify inconsistent unseen count for mailbox ' . $mailbox, [
				'exception' => $e,
			]);
		}

		return min($reportedUnseen, $total);
	}

	/**
	 * @param Horde_Imap_Client_Socket $client
	 * @param string $oldName
	 * @param string $newName
	 *
	 * @throws Horde_Imap_Client_Exception
	 */
	public function renameFolder(Horde_Imap_Client_Socket $client,
		string $oldName,
		string $newName): void {
		$client->renameMailbox($oldName, $newName);
	}

	/**
	 * @param Folder[] $folders
	 *
	 * @return void
	 */
	public function detectFolderSpecialUse(array $folders): void {
		foreach ($folders as $folder) {
			$this->detectSpecialUse($folder);
		}
	}

	/**
	 * Get the special use of the mailbox
	 *
	 * This method reads the attributes sent by the server
	 *
	 * @param Folder $folder
	 *
	 * @return void
	 */
	protected function detectSpecialUse(Folder $folder): void {
		/*
		 * @todo: support multiple attributes on same folder
		 * "any given server or  message store may support
		 *  any combination of the attributes"
		 *  https://tools.ietf.org/html/rfc6154
		 */
		/* Convert attributes to lowercase, because gmail
		 * returns them as lowercase (eg. \trash and not \Trash)
		 */
		$specialUseAttributes = [
			strtolower(Horde_Imap_Client::SPECIALUSE_ALL),
			strtolower(Horde_Imap_Client::SPECIALUSE_ARCHIVE),
			strtolower(Horde_Imap_Client::SPECIALUSE_DRAFTS),
			strtolower(Horde_Imap_Client::SPECIALUSE_FLAGGED),
			strtolower(Horde_Imap_Client::SPECIALUSE_JUNK),
			strtolower(Horde_Imap_Client::SPECIALUSE_SENT),
			strtolower(Horde_Imap_Client::SPECIALUSE_TRASH)
		];

		$attributes = array_map(static fn ($n) => strtolower($n), $folder->getAttributes());

		foreach ($specialUseAttributes as $attr) {
			if (in_array($attr, $attributes)) {
				$folder->addSpecialUse(ltrim($attr, '\\'));
			}
		}

		if (empty($folder->getSpecialUse())) {
			$this->guessSpecialUse($folder);
		}
	}

	/**
	 * Assign a special use based on the name
	 *
	 * @param Folder $folder
	 *
	 * @return void
	 */
	protected function guessSpecialUse(Folder $folder): void {
		$specialFoldersDict = [
			'inbox' => ['inbox'],
			'sent' => ['sent', 'sent items', 'sent messages', 'sent-mail', 'sentmail'],
			'drafts' => ['draft', 'drafts'],
			'archive' => ['archive', 'archives'],
			'trash' => ['deleted messages', 'trash'],
			'junk' => ['junk', 'spam', 'bulk mail'],
		];

		if ($folder->getDelimiter() === null) {
			$lowercaseExplode = [$folder->getMailbox()];
		} else {
			$lowercaseExplode = explode($folder->getDelimiter(), $folder->getMailbox(), 2);
		}
		$lowercaseId = strtolower(array_pop($lowercaseExplode));

		foreach ($specialFoldersDict as $specialRole => $specialNames) {
			if (in_array($lowercaseId, $specialNames)) {
				$folder->addSpecialUse($specialRole);
			}
		}
	}

	/**
	 * @param Horde_Imap_Client_Socket $client
	 * @param string $folderId
	 * @throws ServiceException
	 */
	public function delete(Horde_Imap_Client_Socket $client, string $folderId): void {
		try {
			$client->deleteMailbox($folderId);
		} catch (Horde_Imap_Client_Exception $e) {
			throw new ServiceException('Could not delete mailbox: ' . $e->getMessage(), 0, $e);
		}
	}
}
