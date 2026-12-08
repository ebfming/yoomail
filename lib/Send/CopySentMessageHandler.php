<?php

declare(strict_types=1);
/**
 * SPDX-FileCopyrightText: 2024 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
namespace OCA\YooMail\Send;

use Horde_Imap_Client;
use Horde_Imap_Client_Exception;
use Horde_Imap_Client_Socket;
use OCA\YooMail\Account;
use OCA\YooMail\Db\LocalMessage;
use OCA\YooMail\Db\Mailbox;
use OCA\YooMail\Db\MailboxMapper;
use OCA\YooMail\IMAP\MailboxSync;
use OCA\YooMail\IMAP\MessageMapper;
use OCA\YooMail\Service\Sync\ImapToDbSynchronizer;
use OCP\AppFramework\Db\DoesNotExistException;
use Psr\Log\LoggerInterface;
use Throwable;

/**
 * Copies the transmitted message into the configured Sent mailbox.
 *
 * @version b-2026.12.08
 */
class CopySentMessageHandler extends AHandler {
	public function __construct(
		private MailboxMapper $mailboxMapper,
		private LoggerInterface $logger,
		private MessageMapper $messageMapper,
		private ImapToDbSynchronizer $synchronizer,
		private MailboxSync $mailboxSync,
	) {
	}

	#[\Override]
	public function process(
		Account $account,
		LocalMessage $localMessage,
		Horde_Imap_Client_Socket $client,
	): LocalMessage {
		if ($localMessage->getStatus() === LocalMessage::STATUS_PROCESSED) {
			return $this->processNext($account, $localMessage, $client);
		}

		$rawMessage = $localMessage->getRaw();
		if ($rawMessage === null) {
			$localMessage->setStatus(LocalMessage::STATUS_IMAP_SENT_MAILBOX_FAIL);
			return $localMessage;
		}

		$sentMailboxId = $account->getMailAccount()->getSentMailboxId();
		if ($sentMailboxId === null) {
			// We can't write the "sent mailbox" status here bc that would trigger an additional send.
			// Thus, we leave the "imap copy to sent mailbox" status.
			$localMessage->setStatus(LocalMessage::STATUS_IMAP_SENT_MAILBOX_FAIL);
			$this->logger->warning("No sent mailbox exists, can't save sent message");
			return $localMessage;
		}

		// Save the message in the sent mailbox
		try {
			$sentMailbox = $this->mailboxMapper->findById(
				$sentMailboxId
			);
		} catch (DoesNotExistException $e) {
			// We can't write the "sent mailbox" status here bc that would trigger an additional send.
			// Thus, we leave the "imap copy to sent mailbox" status.
			$localMessage->setStatus(LocalMessage::STATUS_IMAP_SENT_MAILBOX_FAIL);
			$this->logger->error('Sent mailbox could not be found', [
				'exception' => $e,
			]);

			return $localMessage;
		}

		try {
			$newUid = $this->messageMapper->save(
				$client,
				$sentMailbox,
				$rawMessage,
			);
			$this->cacheSentMessageLocally($account, $sentMailbox, $client, $newUid);
			$localMessage->setStatus(LocalMessage::STATUS_PROCESSED);
		} catch (Horde_Imap_Client_Exception $e) {
			$localMessage->setStatus(LocalMessage::STATUS_IMAP_SENT_MAILBOX_FAIL);
			$this->logger->error('Could not copy message to sent mailbox', [
				'exception' => $e,
			]);
			return $localMessage;
		}

		return $this->processNext($account, $localMessage, $client);
	}

	/**
	 * Persist the just-appended Sent message in the local database without
	 * waiting for the next background or realtime sync.
	 *
	 * The IMAP copy is the authoritative one. This incremental sync only fills
	 * the local cache so the Sent folder is immediately available locally and
	 * does not have to be fetched from the server on the first visit.
	 *
	 * @param Account $account
	 * @param Mailbox $sentMailbox
	 * @param Horde_Imap_Client_Socket $client
	 * @param int $newUid
	 * @return void
	 */
	private function cacheSentMessageLocally(
		Account $account,
		Mailbox $sentMailbox,
		Horde_Imap_Client_Socket $client,
		int $newUid,
	): void {
		if (!$sentMailbox->isCached()) {
			return;
		}

		try {
			$this->synchronizer->syncWithDelta(
				$account,
				$client,
				$sentMailbox,
				$this->logger,
				Horde_Imap_Client::SYNC_NEWMSGSUIDS,
				null,
				false,
				true,
			);
			$this->mailboxSync->syncStats($client, $sentMailbox);
		} catch (Throwable $e) {
			// The message is already on the server. Failing to update the local
			// cache must not turn a successful send into an error.
			$this->logger->warning('Could not cache sent message locally', [
				'exception' => $e,
				'accountId' => $account->getId(),
				'mailboxId' => $sentMailbox->getId(),
				'uid' => $newUid,
			]);
		}
	}
}
