<?php

namespace Kanboard\Plugin\Diorama\Model;

use Kanboard\Core\Base;
use PDOStatement;
use PicoDb\Table;
use RuntimeException;

class SceneModel extends Base
{
    public const TABLE = 'diorama_scenes';

    private const EDITABLE_FIELDS = [
        'task_id', 'title', 'code', 'params', 'locks', 'camera', 'packs', 'thumbnail',
    ];

    /** Scene JSON fields and the thumbnail data URL are stored as text. */
    public function create(array $values): int
    {
        $now = time();
        $values = array_intersect_key($values, array_flip([...self::EDITABLE_FIELDS, 'project_id', 'creator_id'])) + [
            'code' => '',
            'params' => '{}',
            'locks' => '[]',
            'camera' => '{}',
            'packs' => '[]',
            'created_at' => $now,
            'updated_at' => $now,
        ];

        return $this->db->table(self::TABLE)->insert($values) ? $this->db->getLastId() : 0;
    }

    public function getById(int $id): ?array
    {
        return $this->db->table(self::TABLE)->eq('id', $id)->eq('is_removed', 0)->findOne();
    }

    public function getAllByProject(int $projectId): array
    {
        return $this->projectListQuery($projectId)->findAll();
    }

    public function listSummaries(int $projectId, ?int $taskId = null): array
    {
        $query = $this->projectListQuery($projectId)->columns('id', 'title', 'thumbnail', 'task_id', 'updated_at');
        if ($taskId !== null) {
            $query->eq('task_id', $taskId);
        }

        return $query->findAll();
    }

    private function projectListQuery(int $projectId): Table
    {
        return $this->db->table(self::TABLE)->eq('project_id', $projectId)->eq('is_removed', 0)
            ->orderBy('updated_at', 'DESC')->orderBy('id', 'DESC');
    }

    public function update(int $id, array $values): bool
    {
        return $this->write($id, $values) !== false;
    }

    public function updateIfVersion(int $id, array $fields, string $expectedVersion): bool
    {
        $result = $this->write($id, $fields, $expectedVersion);
        if ($result === false) {
            throw new RuntimeException('Unable to save the Diorama scene.');
        }

        return $result->rowCount() === 1;
    }

    private function write(int $id, array $fields, ?string $expectedVersion = null): PDOStatement|false
    {
        $fields = array_intersect_key($fields, array_flip(self::EDITABLE_FIELDS));
        $columns = $this->db->escapeIdentifierList(array_keys($fields));
        $assignments = array_map(static fn (string $column): string => $column.' = ?', $columns);
        // Advance the version even when writes land in the same second.
        $assignments[] = 'updated_at = CASE WHEN updated_at < ? THEN ? ELSE updated_at + 1 END';
        $sql = 'UPDATE '.self::TABLE.' SET '.implode(', ', $assignments).' WHERE id = ? AND is_removed = 0';
        $now = time();
        $parameters = [...array_values($fields), $now, $now, $id];
        if ($expectedVersion !== null) {
            $sql .= ' AND updated_at = ?';
            $parameters[] = $expectedVersion;
        }

        return $this->db->execute($sql, $parameters);
    }

    public function remove(int $id): bool
    {
        $result = $this->db->execute(
            'UPDATE diorama_scenes SET is_removed = 1 WHERE id = ? AND is_removed = 0',
            [$id]
        );

        return $result !== false && $result->rowCount() === 1;
    }
}
