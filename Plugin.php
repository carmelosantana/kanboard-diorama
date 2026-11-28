<?php

namespace Kanboard\Plugin\Diorama;

use Kanboard\Core\Plugin\Base;
use Kanboard\Core\Security\Role;
use Kanboard\Plugin\Diorama\Controller\SceneChatController;
use Kanboard\Plugin\Diorama\Model\RevisionModel;
use Kanboard\Plugin\Diorama\Model\SceneModel;

class Plugin extends Base
{
    public function initialize(): void
    {
        $this->container['dioramaSceneModel'] = static fn ($container) => new SceneModel($container);
        $this->container['dioramaRevisionModel'] = static fn ($container) => new RevisionModel($container);

        $this->route->addRoute('diorama/project/:project_id/scenes', 'SceneController', 'index', 'Diorama');
        $this->route->addRoute('diorama/project/:project_id/gallery', 'SceneController', 'gallery', 'Diorama');
        $this->route->addRoute('diorama/project/:project_id/scenes/create', 'SceneController', 'create', 'Diorama');
        $this->route->addRoute('diorama/scene/:scene_id', 'SceneController', 'show', 'Diorama');
        $this->route->addRoute('diorama/scene/:scene_id/save', 'SceneController', 'save', 'Diorama');
        $this->route->addRoute('diorama/scene/:scene_id/revisions', 'SceneController', 'revisions', 'Diorama');
        $this->route->addRoute('diorama/scene/:scene_id/restore', 'SceneController', 'restore', 'Diorama');
        $this->route->addRoute('diorama/scene/:scene_id/delete', 'SceneController', 'delete', 'Diorama');
        $this->route->addRoute('diorama/scene/:scene_id/export', 'SceneExportController', 'attach', 'Diorama');
        $this->route->addRoute('diorama/scene/:scene_id/chat', 'SceneChatController', 'send', 'Diorama');
        $this->hook->on('aiconnector:features', static fn (): array => [[
            'id' => SceneChatController::FEATURE,
            'label' => t('Diorama chat'),
            'plugin' => 'Diorama',
        ]]);

        foreach (['template:project-header:view-switcher', 'template:project:header:view-switcher'] as $hook) {
            $this->helper->hook->attachCallable($hook, 'Diorama:project/tab', fn (array $project) => [
                'canView' => $this->projectRole((int) $project['id']) !== '',
            ]);
        }
        $this->helper->hook->attachCallable('template:task:show:before-subtasks', 'Diorama:task/scenes_box',
            function (array $task): array {
                $projectId = (int) $task['project_id'];
                $role = $this->projectRole($projectId);

                return [
                    'canView' => $role !== '',
                    'canCreate' => $role !== '' && $role !== Role::PROJECT_VIEWER,
                    'scenes' => $role === '' ? [] : $this->dioramaSceneModel->listSummaries($projectId, (int) $task['id']),
                ];
            }
        );
        $this->hook->on('template:layout:css', ['template' => 'plugins/Diorama/Assets/css/gallery.css']);
    }

    private function projectRole(int $projectId): string
    {
        return $this->userSession->isAdmin()
            ? Role::PROJECT_MANAGER
            : $this->helper->projectRole->getProjectUserRole($projectId);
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
        return '1.0.0';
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
