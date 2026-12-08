<?php

declare(strict_types=1);

/**
 * SPDX-FileCopyrightText: 2021 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 */

namespace OCA\YooMail\Controller;

use OCA\YooMail\Contracts\IMailManager;
use OCA\YooMail\Exception\ClientException;
use OCA\YooMail\Exception\RemoteMessageMissingException;
use OCA\YooMail\Exception\ServiceException;
use OCA\YooMail\Http\JsonResponse as YooMailJsonResponse;
use OCA\YooMail\Http\TrapError;
use OCA\YooMail\Notification\MailEventDispatcher;
use OCA\YooMail\Service\AccountService;
use OCA\YooMail\Service\AiIntegrations\AiIntegrationsService;
use OCA\YooMail\Service\DelegationService;
use OCA\YooMail\Service\SnoozeService;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Db\DoesNotExistException;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\OpenAPI;
use OCP\AppFramework\Http\JSONResponse;
use OCP\IL10N;
use OCP\IRequest;
use Psr\Log\LoggerInterface;
use Throwable;

#[OpenAPI(scope: OpenAPI::SCOPE_IGNORE)]
class ThreadController extends Controller {
	private string $currentUserId;
	private AccountService $accountService;
	private IMailManager $mailManager;
	private SnoozeService $snoozeService;
	private AiIntegrationsService $aiIntergrationsService;
	private LoggerInterface $logger;
	private DelegationService $delegationService;
	private IL10N $l10n;


	public function __construct(string $appName,
		IRequest $request,
		string $userId,
		AccountService $accountService,
		IMailManager $mailManager,
		SnoozeService $snoozeService,
		AiIntegrationsService $aiIntergrationsService,
		LoggerInterface $logger,
		DelegationService $delegationService,
		IL10N $l10n,
		private MailEventDispatcher $mailEventDispatcher) {
		parent::__construct($appName, $request);
		$this->currentUserId = $userId;
		$this->accountService = $accountService;
		$this->mailManager = $mailManager;
		$this->snoozeService = $snoozeService;
		$this->aiIntergrationsService = $aiIntergrationsService;
		$this->logger = $logger;
		$this->delegationService = $delegationService;
		$this->l10n = $l10n;
	}

	/**
	 * @NoAdminRequired
	 *
	 * @param int $id
	 * @param int $destMailboxId
	 *
	 * @return JSONResponse
	 * @throws ClientException
	 * @throws ServiceException
	 */
	#[TrapError]
	public function move(int $id, int $destMailboxId): JSONResponse {
		try {
			$effectiveUserId = $this->delegationService->resolveMessageUserId($id, $this->currentUserId);
			$message = $this->mailManager->getMessage($effectiveUserId, $id);
			$srcMailbox = $this->mailManager->getMailbox($effectiveUserId, $message->getMailboxId());
			$srcAccount = $this->accountService->find($effectiveUserId, $srcMailbox->getAccountId());
			$dstMailbox = $this->mailManager->getMailbox($effectiveUserId, $destMailboxId);
			$dstAccount = $this->accountService->find($effectiveUserId, $dstMailbox->getAccountId());
		} catch (DoesNotExistException $e) {
			return new JSONResponse([], Http::STATUS_FORBIDDEN);
		}

		$this->delegationService->assertMailboxAccess($destMailboxId, $this->currentUserId);

		$threadRootId = $message->getThreadRootId();
		if ($threadRootId === null) {
			return new JSONResponse([], Http::STATUS_NOT_FOUND);
		}
		$this->mailManager->moveThread(
			$srcAccount,
			$srcMailbox,
			$dstAccount,
			$dstMailbox,
			$threadRootId
		);
		$this->delegationService->logDelegatedAction($this->currentUserId, $effectiveUserId, "$this->currentUserId moved thread <$id> to mailbox <$destMailboxId> on behalf of $effectiveUserId");

		return new JSONResponse();
	}

	/**
	 * @NoAdminRequired
	 *
	 * @param int $id
	 * @param int $unixTimestamp
	 * @param int $destMailboxId
	 *
	 * @return JSONResponse
	 * @throws ClientException
	 * @throws ServiceException
	 */
	#[TrapError]
	public function snooze(int $id, int $unixTimestamp, int $destMailboxId): JSONResponse {
		try {
			$effectiveUserId = $this->delegationService->resolveMessageUserId($id, $this->currentUserId);
			$selectedMessage = $this->mailManager->getMessage($effectiveUserId, $id);
			$srcMailbox = $this->mailManager->getMailbox($effectiveUserId, $selectedMessage->getMailboxId());
			$srcAccount = $this->accountService->find($effectiveUserId, $srcMailbox->getAccountId());
			$dstMailbox = $this->mailManager->getMailbox($effectiveUserId, $destMailboxId);
			$dstAccount = $this->accountService->find($effectiveUserId, $dstMailbox->getAccountId());
		} catch (DoesNotExistException $e) {
			return new JSONResponse([], Http::STATUS_FORBIDDEN);
		}

		$this->delegationService->assertMailboxAccess($destMailboxId, $this->currentUserId);

		$this->snoozeService->snoozeThread($selectedMessage, $unixTimestamp, $srcAccount, $srcMailbox, $dstAccount, $dstMailbox);
		$this->delegationService->logDelegatedAction($this->currentUserId, $effectiveUserId, "$this->currentUserId snoozed thread <$id> until <$unixTimestamp> in mailbox <$destMailboxId> on behalf of $effectiveUserId");

		return new JSONResponse();
	}

	/**
	 * @NoAdminRequired
	 *
	 * @param int $id
	 *
	 * @return JSONResponse
	 * @throws ClientException
	 * @throws ServiceException
	 */
	#[TrapError]
	public function unSnooze(int $id): JSONResponse {
		try {
			$effectiveUserId = $this->delegationService->resolveMessageUserId($id, $this->currentUserId);
			$selectedMessage = $this->mailManager->getMessage($effectiveUserId, $id);
		} catch (DoesNotExistException $e) {
			return new JSONResponse([], Http::STATUS_FORBIDDEN);
		}

		$this->snoozeService->unSnoozeThread($selectedMessage, $effectiveUserId);
		$this->delegationService->logDelegatedAction($this->currentUserId, $effectiveUserId, "$this->currentUserId unsnoozed thread <$id> on behalf of $effectiveUserId");

		return new JSONResponse();
	}

	/**
	 * @NoAdminRequired
	 *
	 * @param int $id
	 *
	 * @return JSONResponse
	 */
	public function summarize(int $id): JSONResponse {
		try {
			$effectiveUserId = $this->delegationService->resolveMessageUserId($id, $this->currentUserId);
			$message = $this->mailManager->getMessage($effectiveUserId, $id);
			$mailbox = $this->mailManager->getMailbox($effectiveUserId, $message->getMailboxId());
			$account = $this->accountService->find($effectiveUserId, $mailbox->getAccountId());
		} catch (DoesNotExistException $e) {
			return new JSONResponse([], Http::STATUS_FORBIDDEN);
		}
		$threadRootId = $message->getThreadRootId();
		if ($threadRootId === null || $threadRootId === '') {
			return new JSONResponse([], Http::STATUS_NOT_FOUND);
		}
		$thread = $this->mailManager->getThread($account, $threadRootId);
		try {
			$summary = $this->aiIntergrationsService->summarizeThread(
				$account,
				$threadRootId,
				$thread,
				$this->currentUserId,
			);
		} catch (\Throwable $e) {
			$this->logger->error('Summarizing thread failed: ' . $e->getMessage(), [
				'exception' => $e,
			]);
			return new JSONResponse([], Http::STATUS_NO_CONTENT);
		}

		return new JSONResponse(['data' => $summary]);
	}

	/**
	 * @NoAdminRequired
	 */
	public function generateEventData(int $id): JSONResponse {
		try {
			$effectiveUserId = $this->delegationService->resolveMessageUserId($id, $this->currentUserId);
			$message = $this->mailManager->getMessage($effectiveUserId, $id);
			$mailbox = $this->mailManager->getMailbox($effectiveUserId, $message->getMailboxId());
			$account = $this->accountService->find($effectiveUserId, $mailbox->getAccountId());
		} catch (DoesNotExistException $e) {
			return new JSONResponse([], Http::STATUS_FORBIDDEN);
		}
		$threadRootId = $message->getThreadRootId();
		if ($threadRootId === null || $threadRootId === '') {
			return new JSONResponse([], Http::STATUS_NOT_FOUND);
		}
		$thread = $this->mailManager->getThread($account, $threadRootId);
		try {
			$data = $this->aiIntergrationsService->generateEventData(
				$account,
				$threadRootId,
				$thread,
				$this->currentUserId,
			);
		} catch (ServiceException $e) {
			$this->logger->error('Generating event data failed: ' . $e->getMessage(), [
				'exception' => $e,
			]);
			return new JSONResponse([], Http::STATUS_NO_CONTENT);
		}

		return new JSONResponse(['data' => $data]);
	}

	/**
	 * @NoAdminRequired
	 *
	 * @param int $id
	 *
	 * @return JSONResponse
	 * @throws ClientException
	 * @throws ServiceException
	 */
	#[TrapError]
	public function delete(int $id): JSONResponse {
		try {
			$effectiveUserId = $this->delegationService->resolveMessageUserId($id, $this->currentUserId);
			$message = $this->mailManager->getMessage($effectiveUserId, $id);
			$mailbox = $this->mailManager->getMailbox($effectiveUserId, $message->getMailboxId());
			$account = $this->accountService->find($effectiveUserId, $mailbox->getAccountId());
		} catch (DoesNotExistException $e) {
			return new JSONResponse([], Http::STATUS_FORBIDDEN);
		}

		$threadRootId = $message->getThreadRootId();
		if ($threadRootId === null) {
			return new JSONResponse([], Http::STATUS_NOT_FOUND);
		}

		// The user acted on this thread, so drop its notifications even if the
		// remote delete later fails. This avoids repeating the same reminders.
		try {
			$threadMessages = $this->mailManager->getThread($account, $threadRootId);
			if ($threadMessages === []) {
				$threadMessages = [$message];
			}
			foreach ($threadMessages as $threadMessage) {
				$this->mailEventDispatcher->messageDeleted(
					$effectiveUserId,
					$threadMessage->getMailboxId(),
					$threadMessage->getUid(),
				);
			}
		} catch (Throwable $e) {
			$this->logger->warning('Could not clear Nextcloud notifications before deleting thread', [
				'exception' => $e,
				'messageId' => $id,
			]);
		}

		try {
			$this->mailManager->deleteThread(
				$account,
				$mailbox,
				$threadRootId
			);
		} catch (RemoteMessageMissingException $e) {
			return YooMailJsonResponse::success([
				'remoteMissing' => true,
				'message' => $this->l10n->t('The local message was deleted. The remote message may already have been deleted.'),
			]);
		} catch (Throwable $e) {
			$subject = $message->getSubject() ?: $this->l10n->t('(No subject)');
			$this->logger->error("Could not delete thread <$id>: {$e->getMessage()}", [
				'exception' => $e,
				'messageId' => $id,
				'subject' => $subject,
			]);

			return YooMailJsonResponse::error(
				$this->l10n->t('Could not delete "%1$s". Please contact your administrator.', [$subject]),
				Http::STATUS_INTERNAL_SERVER_ERROR
			);
		}
		$this->delegationService->logDelegatedAction($this->currentUserId, $effectiveUserId, "$this->currentUserId deleted thread <$id> on behalf of $effectiveUserId");

		return new JSONResponse();
	}
}
