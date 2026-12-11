<?php

use Composer\Autoload\ClassLoader;
use Kanboard\Core\Controller\AccessForbiddenException;
use Kanboard\Core\Controller\PageNotFoundException;
use Kanboard\Core\Http\Request;
use Kanboard\Core\Http\Response;
use Kanboard\Plugin\AiConnector\Model\ProviderRegistry;
use Kanboard\Plugin\Diorama\Controller\StudioController;
use KanboardTests\units\Base;

require_once __DIR__.'/AccessTest.php';

class StudioPageTest extends Base
{
    use DioramaSceneRequests;

    public function testShowRendersTheStudioShell(): void
    {
        $page = \Dom\HTMLDocument::createFromString($this->showStudio());
        $shell = $page->querySelector('[data-slot="pane-shell"]');
        $this->assertNotNull($shell);
        $this->assertNotNull($shell->querySelector('[data-slot="app-bar"]'));
        $this->assertNotNull($shell->querySelector('[data-pane="code"] #left-tabs'));
        $frames = $page->getElementsByTagName('iframe');
        $this->assertCount(1, $frames);
        $frame = $shell->querySelector('[data-pane="viewport"] iframe');
        $this->assertNotNull($frame);
        $this->assertSame('allow-scripts', $frame->getAttribute('sandbox'));

        $headings = [];
        foreach ($shell->querySelectorAll('[data-pane="inspector"] h2') as $heading) {
            $headings[] = trim($heading->textContent);
        }
        $this->assertSame(['Dice', 'Populate', 'Parameters', 'Render', 'Export'], $headings);
        $this->assertNotNull($shell->querySelector('[data-slot="status-bar"] #st-gpu'));
        $this->assertCount(2, $shell->querySelectorAll('[role="separator"][tabindex="0"]'));
    }

    public function testStudioPageCarriesThePersonsTheme(): void
    {
        foreach (['light' => 'theme-light', 'dark' => 'theme-dark', 'auto' => 'theme-dark'] as $theme => $class) {
            $this->assertTrue($this->container['userModel']->update(['id' => $this->users['viewer'], 'theme' => $theme]));
            $page = \Dom\HTMLDocument::createFromString($this->showStudio());
            $this->assertSame($class.' preset-newburgh', $page->documentElement->getAttribute('class'), $theme);
            $this->assertSame($theme === 'auto', $page->querySelector('script[src$="Harbor/Assets/js/theme-auto.js"]') !== null, $theme);
            $this->assertSame(
                $theme === 'auto' ? 'light dark' : $theme,
                $page->querySelector('meta[name="color-scheme"]')->getAttribute('content')
            );
        }
    }

    public function testSceneJsonRoundTripsThroughAnEscapedAttributeWithAReusableCsrfToken(): void
    {
        $code = 'const caption = \'<tag title="quote"> &quot; café\';';
        $this->assertTrue($this->container['dioramaSceneModel']->update($this->scene, [
            'code' => $code,
            'params' => '{"height":3}',
        ]));
        $html = $this->showStudio();
        $page = \Dom\HTMLDocument::createFromString($html);
        $shell = $page->querySelector('[data-scene][data-csrf]');
        $this->assertNotNull($shell);
        $this->assertMatchesRegularExpression('/data-scene="\{&quot;/', $html);
        $scene = json_decode($shell->getAttribute('data-scene'), false, 512, JSON_THROW_ON_ERROR);
        $this->assertSame($this->scene, (int) $scene->id);
        $this->assertSame($code, $scene->code);
        $this->assertSame(3, $scene->params->height);
        $this->assertSame($code, $page->getElementById('code')->textContent);
        $this->assertTrue($this->container['token']->validateReusableCSRFToken($shell->getAttribute('data-csrf')));
    }

    public function testStudioStartsItsModuleWithTheResponseNonce(): void
    {
        $page = \Dom\HTMLDocument::createFromString($this->showStudio());
        $script = $page->querySelector('script[type="module"][nonce]');
        $this->assertNotNull($script);
        $this->assertStringContainsString('"/plugins/Diorama/Assets/js/studio.js"', $script->textContent);
        $this->assertStringContainsString('startStudio();', $script->textContent);
        $headers = (new ReflectionProperty(Response::class, 'httpHeaders'))->getValue($this->container['response']);
        $this->assertStringContainsString("'nonce-".$script->getAttribute('nonce')."'", $headers['Content-Security-Policy']);
    }

    public function testEditableSceneExposesItsSaveRouteAndTheTokenItAccepts(): void
    {
        $page = \Dom\HTMLDocument::createFromString($this->showStudio('member'));
        $shell = $page->getElementById('shell');
        $this->assertSame('/diorama/scene/'.$this->scene.'/save', $shell->getAttribute('data-save-url'));
        [$status] = $this->callScene('save', 'member', 'POST', ['scene_id' => $this->scene],
            body: '{"locks":["sky"]}', csrf: $shell->getAttribute('data-csrf'));
        $this->assertSame(200, $status);
        $this->assertSame('["sky"]', $this->container['dioramaSceneModel']->getById($this->scene)['locks']);
    }

    public function testReadOnlyAndUnsavedScenesHaveNoSaveUrl(): void
    {
        foreach ([['viewer', []], ['member', ['scene_id' => null]]] as [$user, $query]) {
            $page = \Dom\HTMLDocument::createFromString($this->showStudio($user, $query));
            $this->assertFalse($page->getElementById('shell')->hasAttribute('data-save-url'));
        }
    }

    public function testShowChecksAccessAgainstTheScenesProject(): void
    {
        $this->expectException(AccessForbiddenException::class);
        $this->showStudio('outsider', ['project_id' => $this->otherProject]);
    }

    public function testShowRejectsAMissingScene(): void
    {
        $this->expectException(PageNotFoundException::class);
        $this->showStudio(query: ['scene_id' => $this->scene + 1]);
    }

    /**
     * @runInSeparateProcess
     * @preserveGlobalState disabled
     * @dataProvider connectorStates
     */
    public function testChatTabRequiresAReadyConnector(?bool $ready, bool $supportsReservations = true): void
    {
        if ($ready === null) {
            foreach (spl_autoload_functions() as $autoload) {
                if (is_array($autoload) && $autoload[0] instanceof ClassLoader) {
                    $autoload[0]->setPsr4('Kanboard\\Plugin\\AiConnector\\', []);
                    $autoload[0]->setPsr4('Kanboard\\Plugin\\', []);
                }
            }
        } else {
            $registry = new class {
                public static bool $ready;

                public function isReady(): bool
                {
                    return self::$ready;
                }
            };
            $registry::$ready = $ready;
            class_alias($registry::class, ProviderRegistry::class);
            $quota = $supportsReservations ? new class {
                public function reserve(): void {}
            } : new class {};
            class_alias($quota::class, \Kanboard\Plugin\AiConnector\Model\AiQuota::class);
        }
        $this->assertSame($ready !== null, class_exists(ProviderRegistry::class));

        $page = \Dom\HTMLDocument::createFromString($this->showStudio());
        $expected = $ready === true && $supportsReservations;
        $this->assertSame($expected, $page->querySelector('#left-tabs [data-tab="chat"]') !== null);
        $this->assertSame($expected, $page->getElementById('chat') !== null);
    }

    public static function connectorStates(): array
    {
        return [
            'absent' => [null],
            'unready' => [false],
            'ready' => [true],
            'pre-reservation connector' => [true, false],
        ];
    }

    private function showStudio(string $user = 'viewer', array $query = []): string
    {
        $_SESSION['user'] = $this->container['userModel']->getById($this->users[$user]);
        $this->container['request'] = new Request(
            $this->container,
            ['REQUEST_METHOD' => 'GET', 'PHP_SELF' => '/index.php'],
            $query + ['plugin' => 'Diorama', 'scene_id' => $this->scene]
        );
        $response = $this->getMockBuilder(Response::class)
            ->setConstructorArgs([$this->container])->onlyMethods(['send'])->getMock();
        $this->container['response'] = $response;

        (new StudioController($this->container))->show();

        $this->assertSame(200, (new ReflectionProperty(Response::class, 'httpStatusCode'))->getValue($response));
        return (new ReflectionProperty(Response::class, 'httpBody'))->getValue($response);
    }
}
