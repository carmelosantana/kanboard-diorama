<?php

namespace Kanboard\Plugin\Diorama\Schema;

const VERSION = 1;

function version_1($pdo): void
{
    $pdo->exec('CREATE TABLE IF NOT EXISTS diorama_scenes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        task_id INTEGER NULL REFERENCES tasks(id) ON DELETE SET NULL,
        title VARCHAR(255) NOT NULL,
        code TEXT NOT NULL,
        params TEXT NOT NULL,
        locks TEXT NOT NULL,
        camera TEXT NOT NULL,
        packs TEXT NOT NULL,
        thumbnail TEXT NULL,
        creator_id INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        is_removed INTEGER NOT NULL DEFAULT 0
    )');
    $pdo->exec('CREATE INDEX IF NOT EXISTS diorama_scenes_project_idx ON diorama_scenes(project_id, is_removed)');
    $pdo->exec('CREATE INDEX IF NOT EXISTS diorama_scenes_task_idx ON diorama_scenes(task_id)');

    $pdo->exec('CREATE TABLE IF NOT EXISTS diorama_revisions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        scene_id INTEGER NOT NULL REFERENCES diorama_scenes(id) ON DELETE CASCADE,
        code TEXT NOT NULL,
        params TEXT NOT NULL,
        creator_id INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        source VARCHAR(8) NOT NULL
    )');
    $pdo->exec('CREATE INDEX IF NOT EXISTS diorama_revisions_scene_idx ON diorama_revisions(scene_id, source, created_at)');
}
