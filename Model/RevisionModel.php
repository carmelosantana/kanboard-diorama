<?php

namespace Kanboard\Plugin\Diorama\Model;

use InvalidArgumentException;
use Kanboard\Core\Base;
use PDO;
use RuntimeException;
use Throwable;

class RevisionModel extends Base
{
    public const TABLE = 'diorama_revisions';

    private const EDIT_INTERVAL = 30;
    private const SOURCES = ['edit', 'chat', 'dice', 'populate', 'restore'];

    /** Return the new revision ID, or 0 if the scene is unavailable or the edit is throttled. */
    public function record(int $sceneId, string $source, ?int $creatorId = null): int
    {
        if (! in_array($source, self::SOURCES, true)) {
            throw new InvalidArgumentException('Invalid Diorama revision source.');
        }

        return $this->transaction(function (PDO $pdo) use ($sceneId, $source, $creatorId): int {
            $scene = $this->lockScene($pdo, $sceneId);
            if ($scene === null) {
                return 0;
            }

            $now = time();
            if ($source === 'edit') {
                $recent = $pdo->prepare('SELECT 1 FROM diorama_revisions
                    WHERE scene_id = ? AND source = ? AND created_at > ? LIMIT 1');
                $recent->execute([$sceneId, $source, $now - self::EDIT_INTERVAL]);
                if ($recent->fetchColumn() !== false) {
                    return 0;
                }
            }

            $id = $this->insertSnapshot($pdo, $sceneId, $scene, $source, $now, $creatorId);
            $this->prune($pdo, $sceneId);
            return $id;
        });
    }

    public function restore(int $revisionId, ?int $creatorId = null): bool
    {
        $revision = $this->db->table(self::TABLE)->eq('id', $revisionId)->findOne();
        if ($revision === null) {
            return false;
        }

        $sceneId = (int) $revision['scene_id'];
        return $this->transaction(function (PDO $pdo) use ($sceneId, $revision, $creatorId): bool {
            if ($this->lockScene($pdo, $sceneId) === null) {
                return false;
            }

            if (! $this->container['dioramaSceneModel']->update($sceneId, [
                'code' => $revision['code'],
                'params' => $revision['params'],
            ])) {
                throw new RuntimeException('Unable to restore the Diorama scene.');
            }

            $this->insertSnapshot($pdo, $sceneId, $revision, 'restore', time(), $creatorId);
            $this->prune($pdo, $sceneId);
            return true;
        });
    }

    private function insertSnapshot(
        PDO $pdo,
        int $sceneId,
        array $snapshot,
        string $source,
        int $now,
        ?int $creatorId
    ): int {
        $statement = $pdo->prepare('INSERT INTO diorama_revisions
            (scene_id, code, params, creator_id, created_at, source) VALUES (?, ?, ?, ?, ?, ?)');
        $statement->execute([
            $sceneId, $snapshot['code'], $snapshot['params'],
            $creatorId ?? (int) $this->userSession->getId(), $now, $source,
        ]);

        return $this->db->getLastId();
    }

    private function lockScene(PDO $pdo, int $sceneId): ?array
    {
        $query = 'SELECT code, params FROM diorama_scenes WHERE id = ? AND is_removed = 0';
        if ($pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite') {
            // Start with a write so SQLite acquires the writer lock before reading history.
            $pdo->prepare('UPDATE diorama_scenes SET updated_at = updated_at WHERE id = ? AND is_removed = 0')
                ->execute([$sceneId]);
        } else {
            $query .= ' FOR UPDATE';
        }

        $statement = $pdo->prepare($query);
        $statement->execute([$sceneId]);
        return $statement->fetch(PDO::FETCH_ASSOC) ?: null;
    }

    private function prune(PDO $pdo, int $sceneId): void
    {
        $statement = $pdo->prepare('SELECT id FROM diorama_revisions
            WHERE scene_id = ? ORDER BY created_at DESC, id DESC LIMIT 100');
        $statement->execute([$sceneId]);
        $keep = $statement->fetchAll(PDO::FETCH_COLUMN);
        $placeholders = implode(', ', array_fill(0, count($keep), '?'));
        $delete = $pdo->prepare("DELETE FROM diorama_revisions WHERE scene_id = ? AND id NOT IN ($placeholders)");
        $delete->execute([$sceneId, ...$keep]);
    }

    private function transaction(callable $operation): int|bool
    {
        $pdo = $this->db->getConnection();
        $pdo->beginTransaction();
        try {
            $result = $operation($pdo);
            $pdo->commit();
            return $result;
        } catch (Throwable $exception) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $exception;
        }
    }
}
