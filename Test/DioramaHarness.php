<?php

use Kanboard\Core\Plugin\SchemaHandler;
use Kanboard\Plugin\Diorama\Plugin;

trait DioramaHarness
{
    private int $project;
    private int $creator;

    private function migrateDiorama(): void
    {
        $this->assertFileExists(SchemaHandler::getSchemaFilename('Diorama'));
        (new SchemaHandler($this->container))->loadSchema('Diorama');
    }

    private function setUpDiorama(): void
    {
        $this->migrateDiorama();
        (new Plugin($this->container))->initialize();

        $this->creator = (int) $this->container['userModel']->create(['username' => 'scenes']);
        $this->project = (int) $this->container['projectModel']->create(['name' => 'Scenes']);
    }

    private function createScene(array $values = []): int
    {
        return $this->container['dioramaSceneModel']->create($values + [
            'project_id' => $this->project,
            'creator_id' => $this->creator,
            'title' => 'Island',
        ]);
    }
}
