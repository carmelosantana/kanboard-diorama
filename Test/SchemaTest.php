<?php

use KanboardTests\units\Base;

require_once __DIR__.'/DioramaHarness.php';

class SchemaTest extends Base
{
    use DioramaHarness;

    public function testVersionOneCreatesAllSceneAndRevisionColumns(): void
    {
        $this->migrateDiorama();

        $this->assertEqualsCanonicalizing([
            'id', 'project_id', 'task_id', 'title', 'code', 'params', 'locks', 'camera',
            'packs', 'thumbnail', 'creator_id', 'created_at', 'updated_at', 'is_removed',
        ], $this->columns('diorama_scenes'));
        $this->assertEqualsCanonicalizing([
            'id', 'scene_id', 'code', 'params', 'creator_id', 'created_at', 'source',
        ], $this->columns('diorama_revisions'));
    }

    private function columns(string $table): array
    {
        $statement = $this->container['db']->getConnection()->query("SELECT * FROM $table WHERE 1 = 0");
        $names = [];
        for ($column = 0; $column < $statement->columnCount(); $column++) {
            $names[] = $statement->getColumnMeta($column)['name'];
        }

        return $names;
    }
}
