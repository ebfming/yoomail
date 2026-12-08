<?php

declare(strict_types=1);

/**
 * SPDX-FileCopyrightText: 2026
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\YooMail\Listener;

use OCA\YooMail\AppInfo\Application;
use OCA\YooMail\Db\MailboxMapper;
use OCA\YooMail\Service\AccountService;
use OCA\YooMail\Service\NotificationSettingsService;
use OCP\AppFramework\Http\Events\BeforeTemplateRenderedEvent;
use OCP\AppFramework\Http\TemplateResponse;
use OCP\AppFramework\Services\IInitialState;
use OCP\EventDispatcher\Event;
use OCP\EventDispatcher\IEventListener;
use OCP\IUser;
use OCP\IUserSession;
use OCP\Util;
use Psr\Log\LoggerInterface;
use Throwable;

/**
 * @template-implements IEventListener<Event|BeforeTemplateRenderedEvent>
 * @version b-2026.12.08
 */
class GlobalNotifierAssetsListener implements IEventListener {
	public function __construct(
		private IUserSession $userSession,
		private IInitialState $initialState,
		private NotificationSettingsService $notificationSettingsService,
		private AccountService $accountService,
		private MailboxMapper $mailboxMapper,
		private LoggerInterface $logger,
	) {
	}

	#[\Override]
	public function handle(Event $event): void {
		if (!($event instanceof BeforeTemplateRenderedEvent)) {
			return;
		}

		if (!$event->isLoggedIn() || $event->getResponse()->getRenderAs() !== TemplateResponse::RENDER_AS_USER) {
			return;
		}

		$user = $this->userSession->getUser();
		if (!$user instanceof IUser) {
			return;
		}

		$settings = $this->notificationSettingsService->getUserSettings($user->getUID());
		$this->initialState->provideInitialState(
			'notification-settings',
			$settings
		);
		$this->initialState->provideInitialState(
			'notification-audio-urls',
			$this->notificationSettingsService->getAudioUrls()
		);
		$this->initialState->provideInitialState(
			'notification-unread-by-account',
			($settings['topAppIconEnabled'] ?? false)
				? $this->getInboxUnreadByAccount($user->getUID())
				: []
		);

		// This listener must start before individual Nextcloud app bundles so it can
		// keep one realtime connection alive on every authenticated app page.
		Util::addInitScript(Application::APP_ID, 'yoomail-site-runtime-v5');
	}

	/**
	 * Current INBOX unread counts per account, keyed by account id.
	 *
	 * The global notifier persists its top app icon marker in localStorage. The
	 * initial state lets it reconcile a stale marker after the browser was
	 * closed while messages were read on another device.
	 *
	 * @param string $userId
	 * @return array<int, int>
	 */
	private function getInboxUnreadByAccount(string $userId): array {
		$result = [];

		try {
			foreach ($this->accountService->findByUserId($userId) as $account) {
				$unread = 0;
				foreach ($this->mailboxMapper->findAll($account) as $mailbox) {
					if ($mailbox->isInbox() || $mailbox->isSpecialUse('inbox')) {
						$unread = max($unread, (int)$mailbox->getUnseen());
					}
				}

				if ($unread > 0) {
					$result[$account->getId()] = $unread;
				}
			}
		} catch (Throwable $e) {
			$this->logger->warning('Could not load unread counts for the global notifier', [
				'exception' => $e,
				'userId' => $userId,
			]);
		}

		return $result;
	}
}
