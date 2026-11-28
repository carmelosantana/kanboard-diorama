<?php

use Kanboard\Core\Controller\AccessForbiddenException;
use Kanboard\Core\Controller\PageNotFoundException;
use Kanboard\Core\Http\Request;
use Kanboard\Core\Http\Response;
use Kanboard\Core\Security\Role;
use Kanboard\Plugin\Diorama\Controller\SceneController;
use KanboardTests\units\Base;

require_once __DIR__.'/DioramaHarness.php';

trait DioramaSceneRequests
{
    use DioramaHarness;

    private int $otherProject;
    private int $scene;
    private array $users;

    protected function setUp(): void
    {
        parent::setUp();
        $this->container['route']->enable();
        $this->setUpDiorama();
        $this->otherProject = (int) $this->container['projectModel']->create(['name' => 'Other']);
        foreach ([
            'viewer' => Role::PROJECT_VIEWER,
            'member' => Role::PROJECT_MEMBER,
            'manager' => Role::PROJECT_MANAGER,
            'outsider' => Role::PROJECT_MANAGER,
        ] as $name => $role) {
            $this->users[$name] = (int) $this->container['userModel']->create(['username' => $name]);
            $this->container['projectUserRoleModel']->addUser(
                $name === 'outsider' ? $this->otherProject : $this->project,
                $this->users[$name],
                $role
            );
        }
        $this->scene = $this->createScene(['creator_id' => $this->users['manager']]);
    }

    private function callScene(
        string $action,
        string $user,
        string $method,
        array $query = [],
        array $post = [],
        string $body = '',
        ?string $csrf = 'valid'
    ): array {
        $_SESSION['user'] = $this->container['userModel']->getById($this->users[$user]);
        $server = ['REQUEST_METHOD' => $method];
        if ($csrf !== null) {
            $server['HTTP_X_CSRF_TOKEN'] = $csrf === 'valid' ? $this->container['token']->getReusableCSRFToken() : $csrf;
        }
        unset($this->container['request'], $this->container['response']);
        $request = $this->getMockBuilder(Request::class)
            ->setConstructorArgs([$this->container, $server, $query, $post])
            ->onlyMethods(['getBody'])->getMock();
        $request->method('getBody')->willReturn($body);
        $this->container['request'] = $request;
        $response = $this->getMockBuilder(Response::class)
            ->setConstructorArgs([$this->container])->onlyMethods(['send'])->getMock();
        $this->container['response'] = $response;

        try {
            $controller = new class($this->container, $body) extends SceneController {
                public function __construct($container, private string $body)
                {
                    parent::__construct($container);
                }

                protected function readBody(): string
                {
                    return $this->body;
                }
            };
            $controller->$action();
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

class AccessTest extends Base
{
    use DioramaSceneRequests;

    public function testViewerCanListAndOpenScenesButCannotWriteEvenAsTheCreator(): void
    {
        $viewerScene = $this->createScene(['creator_id' => $this->users['viewer']]);
        $otherScene = $this->createScene(['project_id' => $this->otherProject]);
        [$status, $body] = $this->callScene('index', 'viewer', 'GET', ['project_id' => $this->project]);
        $this->assertSame(200, $status);
        $this->assertEqualsCanonicalizing([$this->scene, $viewerScene], array_map('intval', array_column($body['scenes'], 'id')));

        [$status, $body] = $this->callScene('show', 'viewer', 'GET', ['scene_id' => $this->scene]);
        $this->assertSame(200, $status);
        $this->assertSame($this->scene, (int) $body['id']);

        $this->assertSame(403, $this->callScene('create', 'viewer', 'POST', ['project_id' => $this->project], ['title' => 'Denied'])[0]);
        $this->assertSame(403, $this->callScene('save', 'viewer', 'POST', ['scene_id' => $viewerScene], body: '{"code":"denied"}')[0]);
        $this->assertSame(403, $this->callScene('delete', 'viewer', 'POST', ['scene_id' => $viewerScene])[0]);
        $this->assertSame(403, $this->callScene('show', 'viewer', 'GET', ['scene_id' => $otherScene])[0]);
    }

    public function testMemberCanCreateSaveAndDeleteTheirSceneAndEditAnotherCreatorsScene(): void
    {
        [$status, $body] = $this->callScene('create', 'member', 'POST', ['project_id' => $this->project],
            ['title' => 'Member scene', 'creator_id' => $this->users['manager'], 'project_id' => $this->otherProject]);
        $this->assertSame(201, $status);
        $sceneId = (int) $body['id'];
        $model = $this->container['dioramaSceneModel'];
        $row = $model->getById($sceneId);
        $this->assertSame($this->project, (int) $row['project_id']);
        $this->assertSame($this->users['member'], (int) $row['creator_id']);
        $this->assertSame('Member scene', $row['title']);

        $this->assertSame(200, $this->callScene('save', 'member', 'POST', ['scene_id' => $sceneId], body: '{"code":"own edit"}')[0]);
        $this->assertSame('own edit', $model->getById($sceneId)['code']);
        $this->assertSame(200, $this->callScene('save', 'member', 'POST', ['scene_id' => $this->scene], body: '{"code":"shared edit"}')[0]);
        $this->assertSame('shared edit', $model->getById($this->scene)['code']);

        $this->assertSame(403, $this->callScene('delete', 'member', 'POST', ['scene_id' => $this->scene])[0]);
        $this->assertSame(204, $this->callScene('delete', 'member', 'POST', ['scene_id' => $sceneId])[0]);
        $this->assertNull($model->getById($sceneId));
        $this->assertSame(1, (int) $this->container['db']->table('diorama_scenes')->eq('id', $sceneId)->findOneColumn('is_removed'));
        $this->assertSame(404, $this->callScene('show', 'member', 'GET', ['scene_id' => $sceneId])[0]);
    }

    public function testManagerCanDeleteAnotherCreatorsScene(): void
    {
        $sceneId = $this->createScene(['creator_id' => $this->users['member']]);
        $this->assertSame(204, $this->callScene('delete', 'manager', 'POST', ['scene_id' => $sceneId])[0]);
        $this->assertNull($this->container['dioramaSceneModel']->getById($sceneId));
    }

    public function testOutsiderCannotUseTheirOwnProjectRoleOnAnotherProjectsScene(): void
    {
        $this->assertSame(403, $this->callScene('index', 'outsider', 'GET', ['project_id' => $this->project])[0]);
        $this->assertSame(403, $this->callScene('create', 'outsider', 'POST',
            ['project_id' => $this->project], ['title' => 'Denied'])[0]);

        foreach (['show' => 'GET', 'save' => 'POST', 'delete' => 'POST'] as $action => $method) {
            $this->assertSame(403, $this->callScene($action, 'outsider', $method, [
                'project_id' => $this->otherProject,
                'scene_id' => $this->scene,
            ], body: '{"code":"denied"}')[0], $action);
        }

        $row = $this->container['dioramaSceneModel']->getById($this->scene);
        $this->assertSame('', $row['code']);
    }
}
