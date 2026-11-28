<?php

use KanboardTests\units\Base;

require_once __DIR__.'/DioramaHarness.php';

class SceneModelTest extends Base
{
    use DioramaHarness;

    protected function setUp(): void
    {
        parent::setUp();
        $this->setUpDiorama();
    }

    public function testSceneContentRoundTripsAsText(): void
    {
        $initial = [
            'code' => "box({ name: 'Île' });\n",
            'params' => '{"size":3}',
            'locks' => '["lighting"]',
            'camera' => '{"position":[1,2,3]}',
            'packs' => '[{"id":"core","version":"1.0.0"}]',
        ];
        $updated = [
            'code' => "sphere({ name: 'Crête' });\n",
            'params' => '{"size":10}',
            'locks' => '["sky"]',
            'camera' => '{"position":[2,3,4]}',
            'packs' => '[{"id":"core","version":"2.0.0"}]',
        ];

        $id = $this->createScene($initial);
        $this->assertGreaterThan(0, $id);
        $scenes = $this->container['dioramaSceneModel'];
        $this->assertSame($initial, array_intersect_key($scenes->getById($id), $initial));
        $this->assertTrue($scenes->update($id, $updated));
        $this->assertSame($updated, array_intersect_key($scenes->getById($id), $updated));
        $this->assertSame($updated, array_intersect_key(
            $this->container['db']->table('diorama_scenes')->eq('id', $id)->findOne(),
            $updated
        ));
    }

    public function testUpdateIfVersionFiltersFieldsAndRejectsStaleWrites(): void
    {
        $id = $this->createScene();
        $scenes = $this->container['dioramaSceneModel'];
        $version = (int) $scenes->getById($id)['updated_at'];
        $this->assertTrue($scenes->updateIfVersion($id, [
            'code' => 'box();',
            'is_removed' => 1,
            'updated_at' => 0,
        ], $version));
        $updated = $scenes->getById($id);
        $this->assertGreaterThan($version, (int) $updated['updated_at']);
        $this->assertFalse($scenes->updateIfVersion($id, ['code' => 'stale'], $version));
        $this->assertSame('box();', $scenes->getById($id)['code']);
    }

    public function testRemoveMarksSceneAndExcludesItFromProjectList(): void
    {
        $removed = $this->createScene();
        $kept = $this->createScene();
        $otherProject = (int) $this->container['projectModel']->create(['name' => 'Other scenes']);
        $this->createScene(['project_id' => $otherProject]);
        $scenes = $this->container['dioramaSceneModel'];

        $this->assertTrue($scenes->remove($removed));
        $this->assertEquals(1, $this->container['db']->table('diorama_scenes')->eq('id', $removed)
            ->findOneColumn('is_removed'));
        $this->assertSame([$kept], array_map('intval', array_column($scenes->getAllByProject($this->project), 'id')));
    }

    public function testEditThrottleIsPerSceneAndExpires(): void
    {
        $id = $this->createScene();
        $other = $this->createScene();
        $revisions = $this->container['dioramaRevisionModel'];

        $first = $revisions->record($id, 'edit');
        $this->assertGreaterThan(0, $first);
        $this->assertSame(0, $revisions->record($id, 'edit'));
        $this->assertGreaterThan(0, $revisions->record($other, 'edit'));
        $this->assertCount(1, $this->revisionRows($id));

        $this->container['db']->table('diorama_revisions')->eq('id', $first)
            ->update(['created_at' => time() - 31]);
        $this->assertGreaterThan($first, $revisions->record($id, 'edit'));
        $this->assertCount(2, $this->revisionRows($id));
    }

    public function testNonEditSourcesAlwaysRecord(): void
    {
        $id = $this->createScene();
        $revisions = $this->container['dioramaRevisionModel'];
        $sources = ['edit', 'chat', 'chat', 'dice', 'dice', 'populate', 'populate', 'restore', 'restore'];
        foreach ($sources as $source) {
            $this->assertGreaterThan(0, $revisions->record($id, $source));
        }
        $this->assertSame(0, $revisions->record($id, 'edit'));
        $this->assertSame($sources, array_column($this->revisionRows($id), 'source'));
    }

    public function testRecordingKeepsOnlyTheNewestHundredRevisionsForEachScene(): void
    {
        $id = $this->createScene();
        $other = $this->createScene();
        $revisions = $this->container['dioramaRevisionModel'];
        $ids = [];
        for ($i = 0; $i < 101; $i++) {
            $ids[] = $revisions->record($id, 'chat');
        }
        $otherId = $revisions->record($other, 'chat');

        $this->assertSame(array_slice($ids, 1), array_map('intval', array_column($this->revisionRows($id), 'id')));
        $this->assertSame([$otherId], array_map('intval', array_column($this->revisionRows($other), 'id')));
    }

    public function testRestoreAppliesSnapshotAndRecordsRestoredContent(): void
    {
        $initial = ['code' => 'box();', 'params' => '{"size":3}'];
        $id = $this->createScene($initial);
        $revisions = $this->container['dioramaRevisionModel'];
        $scenes = $this->container['dioramaSceneModel'];
        $revision = $revisions->record($id, 'edit', $this->creator);
        $this->assertGreaterThan(0, $revision);
        $this->assertTrue($scenes->update($id, [
            'code' => 'sphere();',
            'params' => '{"size":10}',
            'locks' => '["lighting"]',
        ]));

        $this->assertTrue($revisions->restore($revision, $this->creator));
        $scene = $scenes->getById($id);
        $this->assertSame($initial, array_intersect_key($scene, $initial));
        $this->assertSame('["lighting"]', $scene['locks']);
        $rows = $this->revisionRows($id);
        $this->assertSame(['edit', 'restore'], array_column($rows, 'source'));
        $this->assertSame($initial, array_intersect_key($rows[1], $initial));
        $this->assertEquals($this->creator, $rows[1]['creator_id']);
    }

    public function testRemovingProjectCascadesToScenesAndRevisions(): void
    {
        $id = $this->createScene();
        $this->assertGreaterThan(0, $this->container['dioramaRevisionModel']->record($id, 'edit'));

        $this->assertTrue($this->container['projectModel']->remove($this->project));
        $this->assertNull($this->container['db']->table('diorama_scenes')->eq('id', $id)->findOne());
        $this->assertSame([], $this->revisionRows($id));
    }

    private function revisionRows(int $sceneId): array
    {
        return $this->container['db']->table('diorama_revisions')->eq('scene_id', $sceneId)
            ->orderBy('id')->findAll();
    }
}
