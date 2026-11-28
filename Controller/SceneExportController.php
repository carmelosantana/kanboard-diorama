<?php

namespace Kanboard\Plugin\Diorama\Controller;

use Kanboard\Controller\BaseController;
use Kanboard\Core\Controller\AccessForbiddenException;
use Kanboard\Core\Controller\PageNotFoundException;
use Kanboard\Core\ObjectStorage\ObjectStorageException;
use Kanboard\Core\Security\Role;
use Kanboard\Core\Thumbnail;

class SceneExportController extends BaseController
{
    private const MAX_BYTES = 40 * 1024 * 1024;
    // Limit GD's decoded allocation independently of the compressed upload size.
    private const MAX_PIXELS = 16 * 1024 * 1024;
    private const PNG_SIGNATURE = "\x89PNG\r\n\x1a\n";

    public function attach(): void
    {
        if ($this->request->getMethod() !== 'POST') {
            $this->response->withHeader('Allow', 'POST')->status(405);
            return;
        }
        if (! $this->token->validateReusableCSRFToken($this->request->getHeader('X-CSRF-Token'))) {
            throw new AccessForbiddenException();
        }

        $sceneId = $this->positiveId($this->request->getStringParam('scene_id'));
        $scene = $sceneId === null ? null : $this->dioramaSceneModel->getById($sceneId);
        if ($scene === null) {
            throw new PageNotFoundException();
        }

        $projectId = (int) $scene['project_id'];
        $userId = (int) $this->userSession->getId();
        $role = $this->userSession->isAdmin()
            ? Role::PROJECT_MANAGER
            : $this->projectUserRoleModel->getUserRole($projectId, $userId);
        if (! $this->userModel->isActive($userId) || ! $this->projectModel->exists($projectId)
            || $role === '' || $role === Role::PROJECT_VIEWER) {
            throw new AccessForbiddenException();
        }

        $model = $this->projectFileModel;
        $ownerId = $projectId;
        $taskParam = $this->request->getStringParam('task_id', null);
        if ($taskParam !== null) {
            $taskId = $this->positiveId($taskParam);
            $task = $taskId === null ? null : $this->taskFinderModel->getById($taskId);
            if ((int) ($task['project_id'] ?? 0) !== $projectId) {
                throw new PageNotFoundException();
            }
            $model = $this->taskFileModel;
            $ownerId = $taskId;
        }

        $png = $this->readPng();
        if (strlen($png) > self::MAX_BYTES) {
            $this->response->json(['error' => 'png_too_large'], 413);
            return;
        }
        $image = str_starts_with($png, self::PNG_SIGNATURE) ? @getimagesizefromstring($png) : false;
        if (! $image || $image[2] !== IMAGETYPE_PNG || $image[0] < 1 || $image[1] < 1) {
            $this->response->json(['error' => 'invalid_png'], 415);
            return;
        }
        $memoryLimit = ini_parse_quantity(ini_get('memory_limit'));
        // GD truecolor uses four bytes per pixel. Allow one more byte per pixel for resize headroom.
        if ($image[0] > intdiv(self::MAX_PIXELS, $image[1])
            || ($memoryLimit !== -1 && memory_get_usage() + $image[0] * $image[1] * 5 > $memoryLimit)) {
            $this->response->json(['error' => 'png_too_large'], 413);
            return;
        }

        try {
            $thumbnail = Thumbnail::createFromString($png)->resize()->toString();
        } catch (\TypeError) {
            // GD can reject the image data after its header has been parsed.
            $this->response->json(['error' => 'invalid_png'], 415);
            return;
        }

        $name = 'diorama-'.$sceneId.'-'.bin2hex(random_bytes(8)).'.png';
        $path = $model->generatePath($ownerId, $name);
        $thumbnailPath = $model->getThumbnailPath($path);
        $stored = [];
        try {
            $this->objectStorage->put($path, $png);
            $stored[] = $path;
            $this->objectStorage->put($thumbnailPath, $thumbnail);
            $stored[] = $thumbnailPath;
            $id = $model->create($ownerId, $name, $path, strlen($png));
            if ($id !== false) {
                $this->response->json(['id' => $id], 201);
                return;
            }
        } catch (ObjectStorageException $error) {
            $this->logger->error($error->getMessage());
        }
        foreach ($stored as $key) {
            try {
                $this->objectStorage->remove($key);
            } catch (ObjectStorageException $error) {
                $this->logger->error($error->getMessage());
            }
        }
        $this->response->json(['error' => 'attach_failed'], 500);
    }

    protected function readPng(): string
    {
        return file_get_contents('php://input', length: self::MAX_BYTES + 1) ?: '';
    }

    private function positiveId(mixed $value): ?int
    {
        if (! is_int($value) && ! is_string($value)) {
            return null;
        }
        $id = filter_var($value, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
        return $id === false ? null : $id;
    }
}
