<?php

namespace Kanboard\Plugin\Diorama\Schema;

const VERSION = 1;

function version_1($pdo): void
{
    $pdo->exec('CREATE TABLE IF NOT EXISTS diorama_scenes (
        id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
        project_id INT NOT NULL,
        task_id INT NULL,
        title VARCHAR(255) NOT NULL,
        code MEDIUMTEXT NOT NULL,
        params MEDIUMTEXT NOT NULL,
        locks MEDIUMTEXT NOT NULL,
        camera MEDIUMTEXT NOT NULL,
        packs MEDIUMTEXT NOT NULL,
        thumbnail MEDIUMTEXT NULL,
        creator_id INT NOT NULL,
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL,
        is_removed TINYINT NOT NULL DEFAULT 0,
        INDEX diorama_scenes_project_idx (project_id, is_removed),
        INDEX diorama_scenes_task_idx (task_id),
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE SET NULL
    ) ENGINE=InnoDB CHARSET=utf8mb4');

    $pdo->exec('CREATE TABLE IF NOT EXISTS diorama_revisions (
        id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
        scene_id INT NOT NULL,
        code MEDIUMTEXT NOT NULL,
        params MEDIUMTEXT NOT NULL,
        creator_id INT NOT NULL,
        created_at BIGINT NOT NULL,
        source VARCHAR(8) NOT NULL,
        INDEX diorama_revisions_scene_idx (scene_id, source, created_at),
        FOREIGN KEY (scene_id) REFERENCES diorama_scenes(id) ON DELETE CASCADE
    ) ENGINE=InnoDB CHARSET=utf8mb4');
}
