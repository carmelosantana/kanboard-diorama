<?php

use KanboardTests\units\Base;
use Kanboard\Core\Http\Request;
use Kanboard\Core\Http\Response;
use Kanboard\Plugin\Diorama\Controller\StudioController;
use Kanboard\Plugin\Diorama\Model\RevisionModel;

require_once __DIR__.'/AccessTest.php';

class SceneControllerTest extends Base
{
    use DioramaSceneRequests;

    public function testRoutesResolveToSceneActions(): void
    {
        foreach ([
            'diorama/project/12/scenes' => 'index',
            'diorama/project/12/scenes/create' => 'create',
            'diorama/scene/23' => 'show',
            'diorama/scene/23/save' => 'save',
            'diorama/scene/23/delete' => 'delete',
            'diorama/scene/23/revisions' => 'revisions',
            'diorama/scene/23/restore' => 'restore',
        ] as $path => $action) {
            $this->assertSame([
                'controller' => 'SceneController',
                'action' => $action,
                'plugin' => 'Diorama',
            ], $this->container['route']->findRoute($path), $path);
        }
    }

    public function testEveryWriteRequiresPostAndCsrf(): void
    {
        $query = ['project_id' => $this->project, 'scene_id' => $this->scene];
        foreach (['create', 'save', 'delete', 'restore'] as $action) {
            $this->assertSame(405, $this->callScene($action, 'manager', 'GET', $query)[0], $action);
            foreach ([null, 'invalid'] as $csrf) {
                $this->assertSame(403, $this->callScene($action, 'manager', 'POST', $query,
                    ['title' => 'Denied'], '{"code":"denied"}', $csrf)[0], $action);
            }
        }
        $this->assertCount(1, $this->container['dioramaSceneModel']->getAllByProject($this->project));
        $this->assertSame('', $this->container['dioramaSceneModel']->getById($this->scene)['code']);
    }

    public function testRevisionsListTheNewestFiftyForThisSceneWithSourceAndAuthor(): void
    {
        $model = $this->container['dioramaRevisionModel'];
        $revisions = $this->container['db']->table(RevisionModel::TABLE);
        $ids = [];
        for ($i = 0; $i < 52; $i++) {
            $ids[] = $model->record($this->scene, 'chat', $this->users['member']);
        }
        $revisions->eq('scene_id', $this->scene)->update(['created_at' => 100]);
        // An older ID with a newer timestamp still sorts first.
        $this->container['db']->table(RevisionModel::TABLE)->eq('id', $ids[0])->update(['created_at' => 101]);
        $model->record($this->createScene(), 'dice', $this->users['manager']);

        $query = ['scene_id' => $this->scene];
        $this->assertSame(403, $this->callScene('revisions', 'outsider', 'GET', $query)[0]);
        $this->assertSame(405, $this->callScene('revisions', 'member', 'POST', $query)[0]);
        [$status, $body] = $this->callScene('revisions', 'viewer', 'GET', $query);
        $this->assertSame(200, $status);
        $this->assertSame([$ids[0], ...array_slice(array_reverse($ids), 0, 49)], array_column($body['revisions'], 'id'));
        $this->assertSame('chat', $body['revisions'][0]['source']);
        $this->assertSame('member', $body['revisions'][0]['author']);
        $this->assertSame($this->users['member'], $body['revisions'][0]['creator_id']);
        $this->assertSame(101, $body['revisions'][0]['created_at']);
    }

    public function testMemberCanRestoreCodeAndParamsAndRecordsTheRestore(): void
    {
        $scenes = $this->container['dioramaSceneModel'];
        $scenes->update($this->scene, ['code' => 'snapshot', 'params' => '{"seed":7}']);
        $id = $this->container['dioramaRevisionModel']->record($this->scene, 'edit', $this->users['manager']);
        $scenes->update($this->scene, ['code' => 'new', 'params' => '{}', 'locks' => '["sky"]']);
        $query = ['scene_id' => $this->scene, 'revision_id' => $id];

        foreach (['viewer', 'outsider'] as $user) {
            $this->assertSame(403, $this->callScene('restore', $user, 'POST', $query)[0]);
        }
        $this->assertSame('new', $scenes->getById($this->scene)['code']);
        $this->assertSame(204, $this->callScene('restore', 'member', 'POST', $query)[0]);
        $row = $scenes->getById($this->scene);
        $this->assertSame('snapshot', $row['code']);
        $this->assertSame('{"seed":7}', $row['params']);
        $this->assertSame('["sky"]', $row['locks']);

        $restored = $this->container['db']->table(RevisionModel::TABLE)->eq('scene_id', $this->scene)
            ->eq('source', 'restore')->findOne();
        $this->assertSame($this->users['member'], (int) $restored['creator_id']);
        $this->assertSame('snapshot', $restored['code']);
    }

    public function testCannotRestoreARevisionFromAnotherScene(): void
    {
        $other = $this->createScene(['project_id' => $this->otherProject, 'code' => 'old']);
        $id = $this->container['dioramaRevisionModel']->record($other, 'edit', $this->users['outsider']);
        $scenes = $this->container['dioramaSceneModel'];
        $scenes->update($other, ['code' => 'new']);
        $this->assertSame(404, $this->callScene('restore', 'member', 'POST', [
            'scene_id' => $this->scene, 'revision_id' => $id,
        ])[0]);
        $this->assertSame('new', $scenes->getById($other)['code']);
        $this->assertSame('', $scenes->getById($this->scene)['code']);
    }

    public function testEditSnapshotsAreThrottledAndResumeAfterThirtySeconds(): void
    {
        $query = ['scene_id' => $this->scene];
        $this->assertSame(200, $this->callScene('save', 'member', 'POST', $query, body: '{"code":"first"}')[0]);
        $this->assertSame(200, $this->callScene('save', 'member', 'POST', $query, body: '{"code":"throttled"}')[0]);
        $edits = fn () => $this->container['db']->table(RevisionModel::TABLE)->eq('scene_id', $this->scene)->eq('source', 'edit');
        $this->assertSame(['first'], array_column($edits()->findAll(), 'code'));
        $edits()->update(['created_at' => time() - 31]);
        $this->assertSame(200, $this->callScene('save', 'member', 'POST', $query, body: '{"code":"next"}')[0]);
        $this->assertSame(['first', 'next'], array_column($edits()->orderBy('id', 'ASC')->findAll(), 'code'));
    }

    public function testActionSourcesRecordEverySuccessfulSave(): void
    {
        $query = ['scene_id' => $this->scene];
        $snapshots = [];
        foreach (['chat', 'dice', 'populate'] as $source) {
            for ($i = 1; $i <= 2; $i++) {
                $code = "$source $i";
                $payload = ['code' => $code, 'source' => $source];
                $this->assertSame(200, $this->callScene('save', 'member', 'POST', $query, body: json_encode($payload))[0]);
                $snapshots[] = ['code' => $code, 'source' => $source];
            }
        }
        $this->assertSame(400, $this->callScene('save', 'member', 'POST', $query,
            body: '{"code":"invalid","source":"restore"}')[0]);
        $rows = $this->container['db']->table(RevisionModel::TABLE)->eq('scene_id', $this->scene)
            ->columns('code', 'source')->orderBy('id', 'ASC')->findAll();
        $this->assertEquals($snapshots, $rows);
    }

    public function testStudioExposesHistoryForSavedScenesAndRestoreForEditors(): void
    {
        foreach (['member' => true, 'viewer' => false, 'standalone' => false] as $role => $canRestore) {
            $saved = $role !== 'standalone';
            $_SESSION['user'] = $this->container['userModel']->getById($this->users[$saved ? $role : 'member']);
            unset($this->container['request'], $this->container['response']);
            $this->container['request'] = new Request($this->container, ['REQUEST_METHOD' => 'GET'],
                $saved ? ['scene_id' => $this->scene] : []);
            $this->container['response'] = $this->getMockBuilder(Response::class)
                ->setConstructorArgs([$this->container])->onlyMethods(['send'])->getMock();
            (new StudioController($this->container))->show();
            $html = (new ReflectionProperty(Response::class, 'httpBody'))->getValue($this->container['response']);
            $page = \Dom\HTMLDocument::createFromString($html);
            $trigger = $page->querySelector('[data-slot="app-bar"] button[aria-controls="scene-history"]');
            $drawer = $page->querySelector('dialog#scene-history');
            if (! $saved) {
                $this->assertNull($trigger);
                $this->assertNull($drawer);
                continue;
            }
            $this->assertNotNull($trigger, $role);
            $this->assertNotNull($drawer, $role);
            $params = ['plugin' => 'Diorama', 'scene_id' => $this->scene];
            $url = $this->container['helper']->url;
            $this->assertSame($url->to('SceneController', 'revisions', $params), $drawer->getAttribute('data-revisions-url'));
            $this->assertSame($canRestore ? $url->to('SceneController', 'restore', $params) : null,
                $drawer->getAttribute('data-restore-url'));
        }
    }

    public function testSaveStoresJsonPayloadAndPreservesSceneIdentity(): void
    {
        $payload = [
            'code' => 'look(false);',
            'params' => ['height' => 3],
            'locks' => ['terrain'],
            'camera' => (object) [],
            'packs' => [['id' => 'core', 'version' => '1.0.0']],
            'thumbnail' => 'data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA',
        ];
        $sent = $payload + ['project_id' => $this->otherProject, 'creator_id' => $this->users['member']];
        [$status] = $this->callScene('save', 'member', 'POST', ['scene_id' => $this->scene], body: json_encode($sent));
        $this->assertSame(200, $status);

        $row = $this->container['dioramaSceneModel']->getById($this->scene);
        $this->assertSame($this->project, (int) $row['project_id']);
        $this->assertSame($this->users['manager'], (int) $row['creator_id']);
        foreach (['code', 'thumbnail'] as $field) {
            $this->assertSame($payload[$field], $row[$field]);
        }
        foreach (['params', 'locks', 'camera', 'packs'] as $field) {
            $this->assertSame(json_encode($payload[$field]), $row[$field]);
        }

        [$status, $body] = $this->callScene('show', 'member', 'GET', ['scene_id' => $this->scene]);
        $this->assertSame(200, $status);
        $this->assertSame(json_decode(json_encode($payload), true), array_intersect_key($body, $payload));
    }

    public function testSaveRejectsStaleUpdatedAtAndReturnsTheVersionForRetry(): void
    {
        $query = ['scene_id' => $this->scene];
        $model = $this->container['dioramaSceneModel'];
        $initial = (int) $model->getById($this->scene)['updated_at'];
        [$status, $saved] = $this->callScene('save', 'manager', 'POST', $query,
            body: json_encode(['code' => 'first editor', 'updated_at' => $initial]));
        $this->assertSame(200, $status);
        $this->assertGreaterThan($initial, $saved['updated_at']);

        [$status, $conflict] = $this->callScene('save', 'member', 'POST', $query,
            body: json_encode(['code' => 'second editor', 'locks' => ['sky'], 'updated_at' => $initial]));
        $this->assertSame(409, $status);
        $this->assertSame($saved['updated_at'], $conflict['updated_at']);
        $row = $model->getById($this->scene);
        $this->assertSame('first editor', $row['code']);
        $this->assertSame('[]', $row['locks']);

        [$status, $retry] = $this->callScene('save', 'member', 'POST', $query,
            body: json_encode(['code' => 'second editor', 'updated_at' => $conflict['updated_at']]));
        $this->assertSame(200, $status);
        $this->assertGreaterThan($conflict['updated_at'], $retry['updated_at']);
        $this->assertSame('second editor', $model->getById($this->scene)['code']);
    }

    public function testSaveRejectsOversizeCodeAndThumbnailWithoutChangingTheScene(): void
    {
        $query = ['scene_id' => $this->scene];
        $thumbnailPrefix = 'data:image/webp;base64,';
        foreach ([
            ['code' => str_repeat('a', 200 * 1024 + 1)],
            ['code' => 'valid', 'thumbnail' => $thumbnailPrefix.str_repeat('A', 256 * 1024 - strlen($thumbnailPrefix) + 1)],
        ] as $payload) {
            $this->assertSame(413, $this->callScene('save', 'manager', 'POST', $query, body: json_encode($payload))[0]);
        }
        $model = $this->container['dioramaSceneModel'];
        $this->assertSame('', $model->getById($this->scene)['code']);
        $this->assertNull($model->getById($this->scene)['thumbnail']);

        $code = str_repeat('é', 100 * 1024);
        $this->assertSame(200, $this->callScene('save', 'manager', 'POST', $query, body: json_encode(['code' => $code]))[0]);
        $this->assertSame($code, $model->getById($this->scene)['code']);
    }

    public function testSaveRejectsAnOversizedRequestBeforeDecoding(): void
    {
        [$status, $body] = $this->callScene('save', 'manager', 'POST', ['scene_id' => $this->scene],
            body: str_repeat('x', 640 * 1024 + 1));

        $this->assertSame(413, $status);
        $this->assertSame(['error' => 'payload_too_large'], $body);
    }

    public function testSaveRejectsOversizedEncodedJsonFields(): void
    {
        foreach (['params', 'locks', 'camera', 'packs'] as $field) {
            [$status, $body] = $this->callScene('save', 'manager', 'POST', ['scene_id' => $this->scene],
                body: json_encode([$field => [str_repeat('x', 64 * 1024)]]));
            $this->assertSame(413, $status, $field);
            $this->assertSame(['error' => $field.'_too_large'], $body, $field);
        }

        $row = $this->container['dioramaSceneModel']->getById($this->scene);
        $this->assertSame('{}', $row['params']);
        $this->assertSame('[]', $row['locks']);
        $this->assertSame('{}', $row['camera']);
        $this->assertSame('[]', $row['packs']);
    }

    public function testSaveWithoutUpdatedAtOverwritesTheLatestCodeAndInvalidatesEditorVersions(): void
    {
        $query = ['scene_id' => $this->scene];
        $model = $this->container['dioramaSceneModel'];
        $initial = (int) $model->getById($this->scene)['updated_at'];
        [$status, $editorSave] = $this->callScene('save', 'manager', 'POST', $query,
            body: json_encode(['code' => 'editor code', 'updated_at' => $initial]));
        $this->assertSame(200, $status);

        [$status, $versionlessSave] = $this->callScene('save', 'member', 'POST', $query,
            body: json_encode(['code' => 'versionless code']));
        $this->assertSame(200, $status);
        $this->assertGreaterThan($editorSave['updated_at'], $versionlessSave['updated_at']);
        $this->assertSame('versionless code', $model->getById($this->scene)['code']);

        [$status, $conflict] = $this->callScene('save', 'manager', 'POST', $query,
            body: json_encode(['code' => 'stale code', 'updated_at' => $editorSave['updated_at']]));
        $this->assertSame(409, $status);
        $this->assertSame($versionlessSave['updated_at'], $conflict['updated_at']);
    }

    public function testSaveRejectsMalformedPayloads(): void
    {
        foreach ([
            '{',
            '{"updated_at":null}',
            '{"updated_at":"yesterday"}',
            '[]',
            '{"code":["text"]}',
            '{"camera":"{}"}',
            '{"camera":{"distance":1e400}}',
            '{"thumbnail":"data:image/png;base64,AAAA"}',
        ] as $body) {
            $this->assertSame(400, $this->callScene('save', 'manager', 'POST', ['scene_id' => $this->scene], body: $body)[0]);
        }
    }
}
