<?php

namespace Kanboard\Plugin\Diorama;

use Kanboard\Core\Plugin\Base;
use Kanboard\Plugin\Diorama\Model\RevisionModel;
use Kanboard\Plugin\Diorama\Model\SceneModel;

class Plugin extends Base
{
    public function initialize(): void
    {
        $this->container['dioramaSceneModel'] = static fn ($container) => new SceneModel($container);
        $this->container['dioramaRevisionModel'] = static fn ($container) => new RevisionModel($container);

        $this->route->addRoute('diorama/project/:project_id/scenes', 'SceneController', 'index', 'Diorama');
        $this->route->addRoute('diorama/project/:project_id/scenes/create', 'SceneController', 'create', 'Diorama');
        $this->route->addRoute('diorama/scene/:scene_id', 'SceneController', 'show', 'Diorama');
        $this->route->addRoute('diorama/scene/:scene_id/save', 'SceneController', 'save', 'Diorama');
        $this->route->addRoute('diorama/scene/:scene_id/delete', 'SceneController', 'delete', 'Diorama');
    }

    public function getPluginName(): string
    {
        return 'Diorama';
    }

    public function getPluginDescription(): string
    {
        return 'A Bryce-style 3D scene toy for Kanboard: scene scripts in a sandbox, dice, populate and a tilt-shift look, exported to tasks.';
    }

    public function getPluginVersion(): string
    {
        return '0.1.0';
    }

    public function getPluginAuthor(): string
    {
        return 'Carmelo Santana';
    }

    public function getPluginHomepage(): string
    {
        return 'https://github.com/carmelosantana/kanboard-diorama';
    }

    public function getPluginLicense(): string
    {
        return 'MIT';
    }

    public function getCompatibleVersion(): string
    {
        return '>=1.2.47';
    }
}
