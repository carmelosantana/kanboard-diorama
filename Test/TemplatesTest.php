<?php

use Kanboard\Core\Http\Request;
use Kanboard\Core\Http\Response;
use Kanboard\Plugin\Diorama\Controller\SceneController;
use KanboardTests\units\Base;

require_once __DIR__.'/AccessTest.php';

class TemplatesTest extends Base
{
    use DioramaSceneRequests;

    public function testProjectHeaderLinksToScenesGallery(): void
    {
        $project = $this->container['projectModel']->getById($this->project);
        $_SESSION['user'] = $this->container['userModel']->getById($this->users['viewer']);
        $html = $this->container['template']->render('project_header/views', [
            'project' => $project,
            'filters' => ['search' => ''],
        ]);

        $path = 'diorama/project/'.$this->project.'/gallery';
        $this->assertStringContainsString('href="'.$path.'"', $html);
        $this->assertStringContainsString('Scenes</a>', $html);
        $this->assertSame('gallery', $this->container['route']->findRoute($path)['action']);
    }

    public function testGalleryShowsLiveScenesAndStarterOptions(): void
    {
        $thumbnail = 'data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA';
        $id = $this->createScene(['title' => 'Cloud study', 'thumbnail' => $thumbnail]);
        $model = $this->container['dioramaSceneModel'];
        $updatedAt = 1795821604;
        $this->container['db']->table('diorama_scenes')->eq('id', $id)->update(['updated_at' => $updatedAt]);
        $model->remove($this->createScene(['title' => 'Removed scene']));
        $this->createScene(['project_id' => $this->otherProject, 'title' => 'Other project scene']);

        $html = $this->renderGallery();
        $this->assertStringContainsString('Cloud study', $html);
        $this->assertStudioLink($html, $id);
        $this->assertStringContainsString('src="'.$thumbnail.'"', $html);
        $this->assertStringContainsString('datetime="'.gmdate(DATE_ATOM, $updatedAt).'"', $html);
        $this->assertStringContainsString('New scene</button>', $html);
        $this->assertStringContainsString('name="csrf_token"', $html);
        $this->assertStringNotContainsString('Removed scene', $html);
        $this->assertStringNotContainsString('Other project scene', $html);
        foreach (['Random world', 'Island beach', 'Glass &amp; chrome', 'Dusk dunes'] as $preset) {
            $this->assertStringContainsString($preset.'</button>', $html);
        }
        $this->assertSlimSceneQueries();
    }

    public function testTaskBoxShowsOnlyLiveScenesForThatTask(): void
    {
        $task = $this->createTask($this->project);
        $other = $this->createTask($this->project);
        $id = $this->createScene(['title' => 'Linked scene', 'task_id' => $task['id']]);
        $this->createScene(['title' => 'Different task scene', 'task_id' => $other['id']]);
        $removed = $this->createScene(['title' => 'Removed task scene', 'task_id' => $task['id']]);
        $this->container['dioramaSceneModel']->remove($removed);

        $html = $this->renderTaskBox($task);
        $this->assertStringContainsString('Linked scene', $html);
        $this->assertStudioLink($html, $id);
        $this->assertStringContainsString('New scene for this task', $html);
        $this->assertStringNotContainsString('Different task scene', $html);
        $this->assertStringNotContainsString('Removed task scene', $html);
        $this->assertStringNotContainsString('Island', $html);
        $this->assertSlimSceneQueries();
    }

    public function testCreateCanLinkASceneToATaskInTheProject(): void
    {
        $task = $this->createTask($this->project);
        $foreign = $this->createTask($this->otherProject);
        $query = ['project_id' => $this->project];
        [$status, $body] = $this->callScene('create', 'member', 'POST', $query, ['task_id' => (string) $task['id']]);
        $this->assertSame(201, $status);
        $this->assertSame((int) $task['id'], (int) $this->container['dioramaSceneModel']->getById($body['id'])['task_id']);
        $this->assertSame(404, $this->callScene('create', 'member', 'POST', $query, ['task_id' => (string) $foreign['id']])[0]);
    }

    public function testSceneTitlesAreEscapedInBothLists(): void
    {
        $task = $this->createTask($this->project);
        $title = '<script>alert(1)</script>';
        $this->createScene(['task_id' => $task['id'], 'title' => $title]);

        foreach ([$this->renderGallery(), $this->renderTaskBox($task)] as $html) {
            $this->assertStringContainsString('&lt;script&gt;alert(1)&lt;/script&gt;', $html);
            $this->assertStringNotContainsString($title, $html);
        }
    }

    public function testIndexReturnsOnlySlimSceneFields(): void
    {
        [$status, $body] = $this->callScene('index', 'viewer', 'GET', ['project_id' => $this->project]);
        $this->assertSame(200, $status);
        $this->assertEqualsCanonicalizing(
            ['id', 'title', 'thumbnail', 'task_id', 'updated_at'],
            array_keys($body['scenes'][0])
        );
        $this->assertSlimSceneQueries();
    }

    private function createTask(int $projectId): array
    {
        $id = $this->container['taskCreationModel']->create(['project_id' => $projectId, 'title' => 'Test task']);
        return $this->container['taskFinderModel']->getById($id);
    }

    private function renderGallery(): string
    {
        $_SESSION['user'] = $this->container['userModel']->getById($this->users['member']);
        unset($this->container['request'], $this->container['response']);
        $this->container['request'] = new Request($this->container, [
            'REQUEST_METHOD' => 'GET',
            'PHP_SELF' => '/index.php',
            'HTTP_X_REQUESTED_WITH' => 'XMLHttpRequest',
        ], ['project_id' => $this->project]);
        $response = $this->getMockBuilder(Response::class)
            ->setConstructorArgs([$this->container])->onlyMethods(['send'])->getMock();
        $this->container['response'] = $response;
        (new SceneController($this->container))->gallery();

        return (new ReflectionProperty(Response::class, 'httpBody'))->getValue($response);
    }

    private function renderTaskBox(array $task): string
    {
        $_SESSION['user'] = $this->container['userModel']->getById($this->users['member']);
        return $this->container['helper']->hook->render('template:task:show:before-subtasks', [
            'task' => $task,
            'project' => $this->container['projectModel']->getById($this->project),
        ]);
    }

    private function assertSlimSceneQueries(): void
    {
        $queries = str_replace(['`', '"', 'diorama_scenes.'], '', $this->container['db']->getLogMessages());
        $queries = preg_grep('/^SELECT\s+.+\s+FROM diorama_scenes\b/i', $queries);
        $this->assertNotEmpty($queries);
        foreach ($queries as $query) {
            preg_match('/^SELECT\s+(.+?)\s+FROM /i', $query, $matches);
            $this->assertEqualsCanonicalizing(
                ['id', 'title', 'thumbnail', 'task_id', 'updated_at'],
                array_map('trim', explode(',', $matches[1]))
            );
        }
    }

    /** A scene card opens the Studio page, never the scene's JSON endpoint (diorama/scene/:id). */
    private function assertStudioLink(string $html, int $id): void
    {
        $studio = $this->container['helper']->url->href('StudioController', 'show', ['plugin' => 'Diorama', 'scene_id' => $id]);
        $this->assertStringContainsString('href="'.$studio.'"', $html);
        $this->assertStringNotContainsString('href="diorama/scene/'.$id.'"', $html);
        $this->assertStringContainsString('controller=StudioController', $studio);
    }
}
