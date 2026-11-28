<?php

use Kanboard\Core\Controller\AccessForbiddenException;
use Kanboard\Core\Controller\PageNotFoundException;
use Kanboard\Core\Http\Request;
use Kanboard\Core\Http\Response;
use Kanboard\Plugin\Diorama\Controller\SceneExportController;
use Kanboard\Plugin\Diorama\Controller\StudioController;
use KanboardTests\units\Base;

require_once __DIR__.'/AccessTest.php';

class SceneExportControllerTest extends Base
{
    use DioramaSceneRequests;

    private const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAA7EAAAOxAGVKw4bAAAADElEQVQImWNgYGAAAAAEAAGjChXjAAAAAElFTkSuQmCC';

    public function testStudioExposesTheRegisteredAttachmentRouteOnlyForEditableScenes(): void
    {
        $path = '/diorama/scene/'.$this->scene.'/export';
        foreach ([['member', $this->scene], ['viewer', $this->scene], ['member', null]] as [$user, $sceneId]) {
            $_SESSION['user'] = $this->container['userModel']->getById($this->users[$user]);
            $this->container['request'] = new Request(
                $this->container,
                ['REQUEST_METHOD' => 'GET', 'PHP_SELF' => '/index.php'],
                ['scene_id' => $sceneId]
            );
            $response = $this->getMockBuilder(Response::class)
                ->setConstructorArgs([$this->container])->onlyMethods(['send'])->getMock();
            $this->container['response'] = $response;

            (new StudioController($this->container))->show();

            $html = (new ReflectionProperty(Response::class, 'httpBody'))->getValue($response);
            $page = \Dom\HTMLDocument::createFromString($html);
            $button = $page->getElementById('export');
            $this->assertNotNull($button);
            $this->assertNotNull($page->querySelector('select#still-samples'));
            if ($user === 'member' && $sceneId !== null) {
                $this->assertSame($path, $button->getAttribute('data-attach-url'));
                $this->assertSame([
                    'controller' => 'SceneExportController',
                    'action' => 'attach',
                    'plugin' => 'Diorama',
                ], $this->container['route']->findRoute($path));
            } else {
                $this->assertFalse($button->hasAttribute('data-attach-url'));
            }
        }
    }

    public function testMemberAttachesPngToTaskOrProjectAndReceivesFileId(): void
    {
        $taskId = (int) $this->container['taskCreationModel']->create(['project_id' => $this->project, 'title' => 'Render']);
        $png = base64_decode(self::PIXEL);
        foreach ([
            ['task_id', $taskId, 'taskFileModel'],
            ['project_id', $this->project, 'projectFileModel'],
        ] as [$key, $owner, $model]) {
            [$status, $body] = $this->attach($png, $key === 'task_id' ? ['task_id' => $owner] : []);
            $this->assertSame(201, $status);
            $this->assertIsInt($body['id']);
            $file = $this->container[$model]->getById($body['id']);
            $this->assertSame($owner, (int) $file[$key]);
            $this->assertSame($this->users['member'], (int) $file['user_id']);
            $this->assertSame(strlen($png), (int) $file['size']);
            $this->assertSame(1, (int) $file['is_image']);
        }
    }

    public function testRejectsCrossProjectTaskAndInvalidPng(): void
    {
        $foreignTask = (int) $this->container['taskCreationModel']->create(['project_id' => $this->otherProject, 'title' => 'Other']);
        $this->container['objectStorage']->expects($this->never())->method('put');
        $this->assertSame(404, $this->attach(base64_decode(self::PIXEL), ['task_id' => $foreignTask])[0]);
        $this->assertSame(404, $this->attach(base64_decode(self::PIXEL), ['task_id' => 'invalid'])[0]);
        $this->assertSame(415, $this->attach('This is not PNG')[0]);
        $this->assertSame(415, $this->attach("\x89PNG\r\n\x1a\n")[0]);
        $this->assertSame(413, $this->attach(str_repeat('x', 40 * 1024 * 1024 + 1))[0]);
        $this->assertSame([], $this->container['projectFileModel']->getAll($this->project));
        $this->assertSame([], $this->container['taskFileModel']->getAll($foreignTask));
    }

    public function testRequiresPostCsrfAndWriteAccessToSceneProject(): void
    {
        $png = base64_decode(self::PIXEL);
        $this->container['objectStorage']->expects($this->never())->method('put');
        $this->assertSame(405, $this->attach($png, method: 'GET')[0]);
        $this->assertSame(403, $this->attach($png, csrf: null)[0]);
        $this->assertSame(403, $this->attach($png, csrf: 'invalid')[0]);
        foreach (['viewer', 'outsider'] as $user) {
            $this->assertSame(403, $this->attach($png, user: $user)[0]);
        }
    }

    public function testRejectsPngWhenDecodedImageWouldExceedMemoryLimit(): void
    {
        $image = imagecreatetruecolor(2048, 2048);
        ob_start();
        imagepng($image);
        $png = ob_get_clean();
        unset($image);

        $this->container['objectStorage']->expects($this->never())->method('put');
        $limit = ini_set('memory_limit', (string) (memory_get_usage(true) + 8 * 1024 * 1024));
        try {
            $this->assertSame([413, ['error' => 'png_too_large']], $this->attach($png));
        } finally {
            ini_set('memory_limit', $limit);
        }
    }

    private function attach(string $png, array $query = [], string $user = 'member', string $method = 'POST', ?string $csrf = 'valid'): array
    {
        $_SESSION['user'] = $this->container['userModel']->getById($this->users[$user]);
        $server = ['REQUEST_METHOD' => $method, 'CONTENT_TYPE' => 'image/png'];
        if ($csrf !== null) {
            $server['HTTP_X_CSRF_TOKEN'] = $csrf === 'valid' ? $this->container['token']->getReusableCSRFToken() : $csrf;
        }
        unset($this->container['request'], $this->container['response']);
        $this->container['request'] = new Request($this->container, $server, $query + ['scene_id' => $this->scene], []);
        $response = $this->getMockBuilder(Response::class)
            ->setConstructorArgs([$this->container])->onlyMethods(['send'])->getMock();
        $this->container['response'] = $response;

        $controller = $this->getMockBuilder(SceneExportController::class)
            ->setConstructorArgs([$this->container])->onlyMethods(['readPng'])->getMock();
        $controller->method('readPng')->willReturn($png);
        try {
            $controller->attach();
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
