<?php

namespace Kanboard\Plugin\Diorama\Controller;

use Kanboard\Controller\BaseController;
use Kanboard\Core\Controller\AccessForbiddenException;
use Kanboard\Core\Controller\PageNotFoundException;
use Kanboard\Core\Security\Role;

class SceneController extends BaseController
{
    private const MAX_CODE_BYTES = 200 * 1024;
    private const MAX_THUMBNAIL_BYTES = 256 * 1024;
    private const JSON_FIELDS = ['params', 'locks', 'camera', 'packs'];
    private const WEBP_PREFIX = 'data:image/webp;base64,';
    private const DEFAULT_PRESET = 'random-world';

    public function index(): void
    {
        if (! $this->requireMethod('GET')) {
            return;
        }

        $projectId = $this->request->getIntegerParam('project_id');
        $this->requireProjectRole($projectId);
        $this->response->json(['scenes' => $this->dioramaSceneModel->listSummaries($projectId)]);
    }

    public function gallery(): void
    {
        if (! $this->requireMethod('GET')) {
            return;
        }

        $projectId = $this->request->getIntegerParam('project_id');
        $role = $this->requireProjectRole($projectId);
        $project = $this->projectModel->getById($projectId);
        $this->response->html($this->helper->layout->app('Diorama:project/scenes', [
            'project' => $project,
            'title' => $project['name'],
            'scenes' => $this->dioramaSceneModel->listSummaries($projectId),
            'canCreate' => $role !== Role::PROJECT_VIEWER,
        ]));
    }

    public function show(): void
    {
        if (! $this->requireMethod('GET')) {
            return;
        }

        $scene = $this->loadScene();
        $this->requireProjectRole((int) $scene['project_id']);
        $this->response->json($this->decodeScene($scene));
    }

    public function create(): void
    {
        if (! $this->requirePost()) {
            return;
        }

        $projectId = $this->request->getIntegerParam('project_id');
        $this->requireProjectRole($projectId, write: true);
        $title = $this->request->getRawValue('title') ?? t('Untitled scene');
        if (! is_string($title) || trim($title) === '' || mb_strlen(trim($title)) > 255) {
            $this->response->json(['error' => 'invalid_title'], 400);
            return;
        }

        $values = [
            'project_id' => $projectId,
            'creator_id' => (int) $this->userSession->getId(),
            'title' => trim($title),
        ];
        $taskId = $this->request->getRawValue('task_id');
        if ($taskId !== null) {
            $taskId = filter_var($taskId, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
            $task = $taskId === false ? null : $this->taskFinderModel->getById($taskId);
            if ((int) ($task['project_id'] ?? 0) !== $projectId) {
                throw new PageNotFoundException();
            }
            $values['task_id'] = $taskId;
        }

        $openScene = $this->request->getRawValue('open_scene') === '1';
        $preset = $this->request->getRawValue('preset') ?? ($openScene ? self::DEFAULT_PRESET : null);
        if ($preset !== null) {
            // The module exports a JSON object so PHP and the JS tests use the same scripts.
            $source = file_get_contents(__DIR__.'/../Assets/js/lib/presets.js');
            $presets = json_decode(substr($source, strlen('export default ')), true, flags: JSON_THROW_ON_ERROR);
            if (! is_string($preset) || ! isset($presets[$preset])) {
                $this->response->json(['error' => 'invalid_preset'], 400);
                return;
            }
            $values['code'] = implode("\n", $presets[$preset])."\n";
            if ($preset === self::DEFAULT_PRESET) {
                $values['params'] = json_encode(['world seed' => random_int(0, 999)]);
            }
        }

        $id = $this->dioramaSceneModel->create($values);
        if ($id === 0) {
            $this->response->json(['error' => 'create_failed'], 500);
            return;
        }
        if ($openScene) {
            $this->response->withStatusCode(303)->redirect($this->helper->url->to(
                'StudioController',
                'show',
                ['plugin' => 'Diorama', 'scene_id' => $id]
            ));
            return;
        }
        $this->response->json(['id' => $id], 201);
    }

    public function save(): void
    {
        if (! $this->requirePost()) {
            return;
        }

        $scene = $this->loadScene();
        $this->requireProjectRole((int) $scene['project_id'], write: true);
        $payload = json_decode($this->request->getBody());
        if (! $payload instanceof \stdClass
            || (property_exists($payload, 'updated_at') && ! is_int($payload->updated_at))) {
            $this->response->json(['error' => 'invalid_payload'], 400);
            return;
        }

        $values = array_intersect_key(get_object_vars($payload), array_flip(['code', 'thumbnail', ...self::JSON_FIELDS]));
        foreach (['code' => self::MAX_CODE_BYTES, 'thumbnail' => self::MAX_THUMBNAIL_BYTES] as $field => $limit) {
            if (is_string($values[$field] ?? null) && strlen($values[$field]) > $limit) {
                $this->response->json(['error' => $field.'_too_large'], 413);
                return;
            }
        }

        if ((array_key_exists('code', $values) && ! is_string($values['code']))
            || (isset($values['thumbnail']) && ! $this->isWebpDataUrl($values['thumbnail']))) {
            $this->response->json(['error' => 'invalid_payload'], 400);
            return;
        }

        foreach (self::JSON_FIELDS as $field) {
            if (! array_key_exists($field, $values)) {
                continue;
            }
            $value = $values[$field];
            $encoded = is_array($value) || is_object($value) ? json_encode($value) : false;
            if ($encoded === false) {
                $this->response->json(['error' => 'invalid_payload'], 400);
                return;
            }
            $values[$field] = $encoded;
        }

        $id = (int) $scene['id'];
        $currentVersion = (int) $scene['updated_at'];
        // Missing updated_at means last-write-wins for the chat and restore paths.
        $expected = $payload->updated_at ?? null;
        if ($expected !== null && $expected !== $currentVersion) {
            $this->response->json(['error' => 'scene_conflict', 'updated_at' => $currentVersion], 409);
            return;
        }

        if ($values !== []) {
            // Read back the version before another writer can change it.
            $savedVersion = $this->db->transaction(function () use ($id, $values, $expected): int|bool {
                $saved = $expected === null
                    ? $this->dioramaSceneModel->update($id, $values)
                    : $this->dioramaSceneModel->updateIfVersion($id, $values, $expected);

                $version = $saved ? $this->dioramaSceneModel->getById($id)['updated_at'] ?? null : null;
                return $version === null ? false : (int) $version;
            });
            if ($savedVersion === false) {
                if ($expected === null) {
                    $this->response->json(['error' => 'save_failed'], 500);
                } else {
                    $current = $this->loadScene();
                    $this->response->json(['error' => 'scene_conflict', 'updated_at' => (int) $current['updated_at']], 409);
                }
                return;
            }
            $currentVersion = $savedVersion;
        }
        $this->response->json(['id' => $id, 'updated_at' => $currentVersion]);
    }

    public function delete(): void
    {
        if (! $this->requirePost()) {
            return;
        }

        $scene = $this->loadScene();
        $role = $this->requireProjectRole((int) $scene['project_id'], write: true);
        if ($role !== Role::PROJECT_MANAGER && (int) $scene['creator_id'] !== (int) $this->userSession->getId()) {
            throw new AccessForbiddenException();
        }

        if (! $this->dioramaSceneModel->remove((int) $scene['id'])) {
            $this->response->json(['error' => 'delete_failed'], 500);
            return;
        }
        $this->response->status(204);
    }

    private function requireMethod(string $method): bool
    {
        if ($this->request->getMethod() === $method) {
            return true;
        }

        $this->response->withHeader('Allow', $method)->status(405);
        return false;
    }

    private function requirePost(): bool
    {
        if (! $this->requireMethod('POST')) {
            return false;
        }

        $header = $this->request->getHeader('X-CSRF-Token');
        if (! empty($header)) {
            if (! $this->token->validateReusableCSRFToken($header)) {
                throw new AccessForbiddenException();
            }
        } else {
            $this->checkCSRFForm();
        }
        return true;
    }

    private function requireProjectRole(int $projectId, bool $write = false): string
    {
        $userId = (int) $this->userSession->getId();
        if (! $this->userModel->isActive($userId) || ! $this->projectModel->exists($projectId)) {
            throw new AccessForbiddenException();
        }

        $role = $this->userSession->isAdmin()
            ? Role::PROJECT_MANAGER
            : $this->projectUserRoleModel->getUserRole($projectId, $userId);
        if ($this->role->isCustomProjectRole($role)) {
            $role = Role::PROJECT_MEMBER;
        }
        if ($role === '' || ($write && $role === Role::PROJECT_VIEWER)) {
            throw new AccessForbiddenException();
        }
        return $role;
    }

    private function loadScene(): array
    {
        $scene = $this->dioramaSceneModel->getById($this->request->getIntegerParam('scene_id'));
        if ($scene === null) {
            throw new PageNotFoundException();
        }
        return $scene;
    }

    private function decodeScene(array $scene): array
    {
        foreach (self::JSON_FIELDS as $field) {
            $scene[$field] = json_decode($scene[$field]);
        }
        return $scene;
    }

    private function isWebpDataUrl(mixed $value): bool
    {
        if (! is_string($value) || ! str_starts_with($value, self::WEBP_PREFIX)) {
            return false;
        }

        $bytes = base64_decode(substr($value, strlen(self::WEBP_PREFIX)), true);
        return $bytes && (getimagesizefromstring($bytes)[2] ?? null) === IMAGETYPE_WEBP;
    }
}
