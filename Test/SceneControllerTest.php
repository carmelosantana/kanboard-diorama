<?php

use KanboardTests\units\Base;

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
        foreach (['create', 'save', 'delete'] as $action) {
            $this->assertSame(405, $this->callScene($action, 'manager', 'GET', $query)[0], $action);
            foreach ([null, 'invalid'] as $csrf) {
                $this->assertSame(403, $this->callScene($action, 'manager', 'POST', $query,
                    ['title' => 'Denied'], '{"code":"denied"}', $csrf)[0], $action);
            }
        }
        $this->assertCount(1, $this->container['dioramaSceneModel']->getAllByProject($this->project));
        $this->assertSame('', $this->container['dioramaSceneModel']->getById($this->scene)['code']);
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
