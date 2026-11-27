<?php

namespace Kanboard\Plugin\Diorama\Model;

use Kanboard\Core\Base;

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
        return $this->db->table(self::TABLE)->eq('project_id', $projectId)->eq('is_removed', 0)
            ->orderBy('updated_at', 'DESC')->orderBy('id', 'DESC')->findAll();
    }

    public function update(int $id, array $values): bool
    {
        $values = array_intersect_key($values, array_flip(self::EDITABLE_FIELDS));
        $values['updated_at'] = time();

        return $this->db->table(self::TABLE)->eq('id', $id)->eq('is_removed', 0)->update($values);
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
