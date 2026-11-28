<?php

namespace Kanboard\Plugin\Diorama\Controller;

use CarmeloSantana\PHPAgents\Contract\ProviderInterface;
use CarmeloSantana\PHPAgents\Provider\Response;
use Kanboard\Controller\BaseController;
use Kanboard\Core\Controller\AccessForbiddenException;
use Kanboard\Core\Controller\PageNotFoundException;
use Kanboard\Core\Security\Role;
use Kanboard\Plugin\AiConnector\Model\AiQuota;
use Kanboard\Plugin\AiConnector\Model\ProviderRegistry;
use Kanboard\Plugin\Diorama\Model\ChatPrompt;

class SceneChatController extends BaseController
{
    public const FEATURE = 'diorama.chat';
    private const MAX_CODE_BYTES = 200 * 1024;
    private const MAX_BODY_BYTES = 4 * 1024 * 1024;
    private const MAX_REPLY_BYTES = 256 * 1024;
    private const MAX_REPLY_EDITS = 64;
    private const STRING = ['type' => 'string'];
    private const SCHEMA = [
        'type' => 'object',
        'additionalProperties' => false,
        'required' => ['reply', 'kind', 'set', 'replace', 'append', 'code'],
        'properties' => [
            'reply' => self::STRING,
            'kind' => ['type' => 'string', 'enum' => ['none', 'edit', 'rewrite']],
            'set' => ['type' => 'array', 'items' => [
                'type' => 'object',
                'additionalProperties' => false,
                'required' => ['name', 'value'],
                'properties' => ['name' => self::STRING, 'value' => self::STRING],
            ]],
            'replace' => ['type' => 'array', 'items' => [
                'type' => 'object',
                'additionalProperties' => false,
                'required' => ['find', 'with'],
                'properties' => ['find' => self::STRING, 'with' => self::STRING],
            ]],
            'append' => self::STRING,
            'code' => self::STRING,
        ],
    ];

    public function __construct($container, private ?ProviderRegistry $registry = null)
    {
        parent::__construct($container);
    }

    public function send(): void
    {
        if (! class_exists(ProviderRegistry::class) || ! class_exists(AiQuota::class)
            || ! method_exists(AiQuota::class, 'reserve')) {
            throw new PageNotFoundException();
        }
        if ($this->request->getMethod() !== 'POST') {
            $this->response->withHeader('Allow', 'POST')->status(405);
            return;
        }
        if (! $this->token->validateReusableCSRFToken($this->request->getHeader('X-CSRF-Token'))) {
            throw new AccessForbiddenException();
        }

        $sceneId = $this->request->getIntegerParam('scene_id');
        $scene = $sceneId > 0 ? $this->dioramaSceneModel->getById($sceneId) : null;
        if ($scene === null) {
            throw new PageNotFoundException();
        }
        $projectId = (int) $scene['project_id'];
        $userId = (int) $this->userSession->getId();
        $role = $this->userSession->isAdmin()
            ? Role::PROJECT_MANAGER
            : $this->projectUserRoleModel->getUserRole($projectId, $userId);
        if (! $this->userModel->isActive($userId) || ! $this->projectModel->exists($projectId)
            || $role === '' || $role === Role::PROJECT_VIEWER) {
            throw new AccessForbiddenException();
        }

        $registry = $this->registry ?? $this->createRegistry();
        $profileId = $registry->resolve(self::FEATURE, $projectId);
        $profile = $registry->findProfile($profileId);
        if ($profile === null) {
            $this->response->json(['error' => t('No AI profile is configured for Diorama chat.')], 404);
            return;
        }

        $raw = $this->readBody();
        if (strlen($raw) > self::MAX_BODY_BYTES) {
            $this->response->json(['error' => t('The chat request is too large.')], 413);
            return;
        }
        $input = json_decode($raw, true);
        $code = $input['code'] ?? null;
        $text = $input['text'] ?? null;
        $params = $input['params'] ?? [];
        $history = $input['history'] ?? [];
        $lastError = $input['lastError'] ?? '';
        $repair = $input['repair'] ?? null;
        if (! is_string($code) || ! is_string($text) || trim($text) === '' || ! is_array($params)
            || ! is_array($history) || ! is_string($lastError) || ($repair !== null
                && (! is_array($repair) || ! is_string($repair['error'] ?? null)
                    || ! self::matches($repair['reply'] ?? null, self::SCHEMA)))) {
            $this->response->json(['error' => t('Invalid chat request.')], 400);
            return;
        }
        if (strlen($code) > self::MAX_CODE_BYTES) {
            $this->response->json(['error' => t('The scene script exceeds 200 KB.')], 413);
            return;
        }

        $messages = ChatPrompt::build($code, $params, $lastError, $history, $text);
        if ($repair !== null) {
            $messages[] = ['role' => 'assistant', 'content' => json_encode($repair['reply'], JSON_THROW_ON_ERROR)];
            $messages[] = ['role' => 'user', 'content' => 'That did not work: '.$repair['error']
                .' Answer again with the same JSON shape and fix only that.'];
        }
        $quota = new AiQuota($this->container);
        $reservation = $quota->reserve(
            $userId,
            self::FEATURE,
            array_column($messages, 'content'),
            bin2hex(random_bytes(16)),
            300.0
        );
        if (! $reservation->ok()) {
            $this->response->json(['error' => $reservation->message], 429);
            return;
        }

        // The connector's provider permits 300 seconds of idle time. Free the session
        // for other Kanboard requests while generation is in progress.
        if (session_status() === PHP_SESSION_ACTIVE) {
            session_write_close();
        }
        set_time_limit(300);
        $status = 'failed';
        try {
            $reply = $registry->structured($messages, json_encode(self::SCHEMA, JSON_THROW_ON_ERROR), $profileId);
            if (! self::matches($reply, self::SCHEMA)) {
                $this->response->json(['error' => t('The AI provider returned an invalid chat reply.')], 502);
                return;
            }
            $encodedReply = json_encode($reply);
            if ($encodedReply === false || strlen($encodedReply) > self::MAX_REPLY_BYTES
                || count($reply['set']) > self::MAX_REPLY_EDITS
                || count($reply['replace']) > self::MAX_REPLY_EDITS) {
                $this->response->json(['error' => t('The AI provider returned an invalid chat reply.')], 502);
                return;
            }
            if (strlen($reply['code']) > self::MAX_CODE_BYTES || strlen($reply['append']) > self::MAX_CODE_BYTES) {
                $this->response->json(['error' => t('The AI reply exceeds 200 KB of scene code.')], 502);
                return;
            }
            $model = $profile['model'] !== '' ? $profile['model'] : (ProviderRegistry::DEFAULT_MODELS[$profile['provider']] ?? '');
            $this->response->json(['reply' => $reply, 'model' => $model]);
            $status = 'finished';
        } catch (\Throwable $error) {
            $this->logger->error('[Diorama] Chat provider failed: '.$error::class);
            $this->response->json(['error' => t('The AI provider could not answer the chat request.')], 502);
        } finally {
            $quota->closeAttempt($userId, $reservation->attemptId, $status);
        }
    }

    private function createRegistry(): ProviderRegistry
    {
        // Keep the connector's routing, guarded HTTP client, schema handling and decoder.
        // Its registry does not yet take provider options for a structured call.
        return new class($this->container) extends ProviderRegistry {
            public function buildProvider(?string $profileId = null, array $attribution = []): ProviderInterface
            {
                $provider = parent::buildProvider($profileId, $attribution);
                $profile = $this->findProfile($profileId ?? $this->getDefaultProfileId());
                if (($profile['provider'] ?? null) !== self::PROVIDER_OLLAMA) {
                    return $provider;
                }

                return new class($provider) implements ProviderInterface {
                    public function __construct(private ProviderInterface $provider)
                    {
                    }

                    public function structured(array $messages, string $schema, array $options = []): mixed
                    {
                        return $this->provider->structured($messages, $schema, [
                            ...$options,
                            'think' => false,
                            'reasoning_effort' => 'none',
                            'temperature' => 0.2,
                            'num_ctx' => 8192,
                            'keep_alive' => '30m',
                            'stream' => false,
                        ]);
                    }

                    public function chat(array $messages, array $tools = [], array $options = []): Response
                    {
                        return $this->provider->chat($messages, $tools, $options);
                    }

                    public function stream(array $messages, array $tools = [], array $options = []): iterable
                    {
                        return $this->provider->stream($messages, $tools, $options);
                    }

                    public function streamEvents(array $messages, array $tools = [], array $options = []): iterable
                    {
                        return $this->provider->streamEvents($messages, $tools, $options);
                    }

                    public function models(): array
                    {
                        return $this->provider->models();
                    }

                    public function isAvailable(): bool
                    {
                        return $this->provider->isAvailable();
                    }

                    public function getModel(): string
                    {
                        return $this->provider->getModel();
                    }

                    public function withModel(string $model): static
                    {
                        return new self($this->provider->withModel($model));
                    }
                };
            }
        };
    }

    protected function readBody(): string
    {
        return file_get_contents('php://input', length: self::MAX_BODY_BYTES + 1) ?: '';
    }

    private static function matches(mixed $value, array $schema): bool
    {
        if ($schema['type'] === 'string') {
            return is_string($value) && (! isset($schema['enum']) || in_array($value, $schema['enum'], true));
        }
        if (! is_array($value)) {
            return false;
        }
        if ($schema['type'] === 'array') {
            if (! array_is_list($value)) {
                return false;
            }
            foreach ($value as $item) {
                if (! self::matches($item, $schema['items'])) {
                    return false;
                }
            }
            return true;
        }
        if (count($value) !== count($schema['required'])) {
            return false;
        }
        foreach ($schema['properties'] as $key => $property) {
            if (! self::matches($value[$key] ?? null, $property)) {
                return false;
            }
        }
        return true;
    }
}
