<?php

use CarmeloSantana\PHPAgents\Contract\ProviderInterface;
use Kanboard\Core\Controller\AccessForbiddenException;
use Kanboard\Core\Controller\PageNotFoundException;
use Kanboard\Core\Http\Request;
use Kanboard\Core\Http\Response;
use Kanboard\Core\Plugin\SchemaHandler;
use Kanboard\Plugin\AiConnector\Model\AiQuota;
use Kanboard\Plugin\AiConnector\Model\ModelRouting;
use Kanboard\Plugin\AiConnector\Model\ProviderRegistry;
use Kanboard\Plugin\Diorama\Controller\SceneChatController;
use KanboardTests\units\Base;

require_once __DIR__.'/AccessTest.php';

class SceneChatControllerTest extends Base
{
    use DioramaSceneRequests;

    private const REPLY = [
        'reply' => 'Added fog.', 'kind' => 'edit', 'set' => [], 'replace' => [],
        'append' => 'fog({density: 0.01})', 'code' => '',
    ];

    private function registry(): ProviderRegistry
    {
        $autoload = dirname(SchemaHandler::getSchemaFilename('AiConnector'), 2).'/vendor/autoload.php';
        if (! is_file($autoload) || ! class_exists(\Kanboard\Plugin\AiConnector\Plugin::class)) {
            $this->markTestSkipped('AiConnector checkout not present');
        }
        require_once $autoload;
        (new SchemaHandler($this->container))->loadSchema('AiConnector');
        $this->container['configModel']->save([
            ProviderRegistry::PROFILES_KEY => json_encode([
                ['id' => 'default', 'provider' => 'ollama', 'model' => 'default-model'],
                ['id' => 'scene', 'provider' => 'ollama', 'model' => 'scene-model'],
            ]),
            ProviderRegistry::DEFAULT_KEY => 'default',
            ModelRouting::CONFIG_KEY => '{"features":{"diorama.chat":"scene"}}',
            AiQuota::REQUESTS_PER_HOUR => 1,
        ]);
        $this->container['memoryCache']->flush();
        return (new ReflectionMethod(SceneChatController::class, 'createRegistry'))
            ->invoke(new SceneChatController($this->container));
    }

    public function testRegisteredRouteUsesStructuredProviderAndFinishesReservedAttempt(): void
    {
        $registry = $this->registry();
        $this->assertArrayHasKey('diorama.chat', $registry->features());
        $this->assertSame([
            'controller' => 'SceneChatController', 'action' => 'send', 'plugin' => 'Diorama',
        ], $this->container['route']->findRoute('/diorama/scene/'.$this->scene.'/chat'));

        $provider = $this->createMock(ProviderInterface::class);
        $provider->expects($this->once())->method('structured')->willReturnCallback(function ($messages, $schema, $options) {
            $this->assertSame(false, $options['think']);
            $this->assertSame(0.2, $options['temperature']);
            $this->assertSame(8192, $options['num_ctx']);
            $this->assertSame('30m', $options['keep_alive']);
            $this->assertSame(false, $options['stream']);
            $schema = json_decode($schema, true);
            $this->assertSame(array_keys(self::REPLY), $schema['required']);
            $this->assertSame(['none', 'edit', 'rewrite'], $schema['properties']['kind']['enum']);
            $this->assertSame(['find', 'with'], $schema['properties']['replace']['items']['required']);
            return self::REPLY;
        });
        $registry->setProviderForTesting($provider);

        $this->assertSame([200, ['reply' => self::REPLY, 'model' => 'scene-model']], $this->send($registry));
        $this->assertSame(1, $this->container['db']->table(AiQuota::TABLE)
            ->eq('user_id', $this->users['member'])->eq('feature', 'diorama.chat')->count());
        $attempt = $this->container['db']->table(AiQuota::ATTEMPTS_TABLE)
            ->eq('user_id', $this->users['member'])->eq('feature', 'diorama.chat')->findOne();
        $this->assertSame('finished', $attempt['status']);
        $this->assertNotSame('', $attempt['attempt_key']);

        $refusal = (new AiQuota($this->container))->consume($this->users['member'], 'diorama.chat', 'add fog');
        $this->assertIsString($refusal);
        $this->assertSame([429, ['error' => $refusal]], $this->send($registry));
    }

    public function testProviderFailureClosesReservedAttemptAsFailed(): void
    {
        $registry = $this->registry();
        $provider = $this->createMock(ProviderInterface::class);
        $provider->expects($this->once())->method('structured')->willThrowException(new RuntimeException('offline'));
        $registry->setProviderForTesting($provider);

        $this->assertSame(502, $this->send($registry)[0]);
        $this->assertSame('failed', $this->container['db']->table(AiQuota::ATTEMPTS_TABLE)
            ->eq('user_id', $this->users['member'])->eq('feature', 'diorama.chat')->findOneColumn('status'));
    }

    public function testRejectsOversizedCodeAndProviderCodeOrAppend(): void
    {
        $registry = $this->registry();
        $this->container['configModel']->save([AiQuota::REQUESTS_PER_HOUR => 10]);
        $this->container['memoryCache']->flush();
        $oversized = str_repeat('x', 200 * 1024 + 1);
        $provider = $this->createMock(ProviderInterface::class);
        $provider->expects($this->exactly(2))->method('structured')->willReturnOnConsecutiveCalls(
            array_replace(self::REPLY, ['code' => $oversized]),
            array_replace(self::REPLY, ['append' => $oversized])
        );
        $registry->setProviderForTesting($provider);
        $this->assertSame(413, $this->send($registry, ['code' => $oversized])[0]);
        $this->assertSame(502, $this->send($registry)[0]);
        $this->assertSame(502, $this->send($registry)[0]);
    }

    public function testReadsOnlyTheBoundedRequestBody(): void
    {
        $registry = $this->registry();
        $provider = $this->createMock(ProviderInterface::class);
        $provider->expects($this->never())->method('structured');
        $registry->setProviderForTesting($provider);

        $this->assertSame([413, ['error' => 'The chat request is too large.']],
            $this->send($registry, rawBody: str_repeat('x', 4 * 1024 * 1024 + 1)));
    }

    public function testRejectsOversizedOrOverpopulatedProviderReplies(): void
    {
        $registry = $this->registry();
        $this->container['configModel']->save([AiQuota::REQUESTS_PER_HOUR => 10]);
        $this->container['memoryCache']->flush();
        $entry = ['name' => 'height', 'value' => '1'];
        $replacement = ['find' => 'sky({})', 'with' => 'sky({color: "blue"})'];
        $provider = $this->createMock(ProviderInterface::class);
        $provider->expects($this->exactly(3))->method('structured')->willReturnOnConsecutiveCalls(
            array_replace(self::REPLY, ['reply' => str_repeat('x', 256 * 1024)]),
            array_replace(self::REPLY, ['set' => array_fill(0, 65, $entry)]),
            array_replace(self::REPLY, ['replace' => array_fill(0, 65, $replacement)])
        );
        $registry->setProviderForTesting($provider);

        $invalid = [502, ['error' => 'The AI provider returned an invalid chat reply.']];
        $this->assertSame($invalid, $this->send($registry));
        $this->assertSame($invalid, $this->send($registry));
        $this->assertSame($invalid, $this->send($registry));
    }

    public function testRequiresPostCsrfAndSceneProjectMembership(): void
    {
        $registry = $this->registry();
        $provider = $this->createMock(ProviderInterface::class);
        $provider->expects($this->never())->method('structured');
        $registry->setProviderForTesting($provider);

        $this->assertSame(405, $this->send($registry, method: 'GET')[0]);
        $this->assertSame(403, $this->send($registry, csrf: 'invalid')[0]);
        $this->assertSame(403, $this->send($registry, user: 'outsider')[0]);
        $this->assertSame(403, $this->send($registry, user: 'viewer')[0]);
        $this->assertSame(404, $this->send($registry, sceneId: $this->scene + 1)[0]);
    }

    /**
     * @runInSeparateProcess
     * @preserveGlobalState disabled
     */
    public function testConnectorAbsentReturns404(): void
    {
        foreach (spl_autoload_functions() as $autoload) {
            if (is_array($autoload) && $autoload[0] instanceof \Composer\Autoload\ClassLoader) {
                $autoload[0]->setPsr4('Kanboard\\Plugin\\AiConnector\\', []);
                $autoload[0]->setPsr4('Kanboard\\Plugin\\', []);
            }
        }
        $this->assertFalse(class_exists(ProviderRegistry::class));
        $this->assertSame(404, $this->send(null)[0]);
    }

    /**
     * @runInSeparateProcess
     * @preserveGlobalState disabled
     */
    public function testConnectorWithoutReservationsReturns404(): void
    {
        foreach (spl_autoload_functions() as $autoload) {
            if (is_array($autoload) && $autoload[0] instanceof \Composer\Autoload\ClassLoader) {
                $autoload[0]->setPsr4('Kanboard\\Plugin\\AiConnector\\', []);
                $autoload[0]->setPsr4('Kanboard\\Plugin\\', []);
            }
        }
        class_alias((new class {})::class, ProviderRegistry::class);
        class_alias((new class {})::class, AiQuota::class);

        $this->assertFalse(method_exists(AiQuota::class, 'reserve'));
        $this->assertSame(404, $this->send(null)[0]);
    }

    private function send(
        ?ProviderRegistry $registry, array $payload = [], string $user = 'member', string $method = 'POST',
        string $csrf = 'valid', ?int $sceneId = null, ?string $rawBody = null
    ): array {
        $_SESSION['user'] = $this->container['userModel']->getById($this->users[$user]);
        $server = ['REQUEST_METHOD' => $method, 'HTTP_X_CSRF_TOKEN' => $csrf === 'valid'
            ? $this->container['token']->getReusableCSRFToken() : $csrf];
        $request = $this->getMockBuilder(Request::class)
            ->setConstructorArgs([$this->container, $server, ['scene_id' => $sceneId ?? $this->scene], []])
            ->onlyMethods(['getBody'])->getMock();
        $request->expects($this->never())->method('getBody');
        $response = $this->getMockBuilder(Response::class)
            ->setConstructorArgs([$this->container])->onlyMethods(['send'])->getMock();
        unset($this->container['request'], $this->container['response']);
        $this->container['request'] = $request;
        $this->container['response'] = $response;
        try {
            $body = $rawBody ?? json_encode($payload + ['code' => 'sky({})', 'text' => 'Add fog']);
            (new class($this->container, $registry, $body) extends SceneChatController {
                public function __construct($container, ?ProviderRegistry $registry, private string $body)
                {
                    parent::__construct($container, $registry);
                }

                protected function readBody(): string
                {
                    return $this->body;
                }
            })->send();
        } catch (AccessForbiddenException) {
            return [403, null];
        } catch (PageNotFoundException) {
            return [404, null];
        }
        return [
            (new ReflectionProperty(Response::class, 'httpStatusCode'))->getValue($response),
            json_decode((new ReflectionProperty(Response::class, 'httpBody'))->getValue($response) ?: 'null', true),
        ];
    }
}
