<?php if ($canView && ($canCreate || $scenes !== [])): ?>
    <section class="panel diorama-task-scenes">
        <header class="diorama-heading">
            <h3><?= t('Scenes') ?></h3>
            <?php if ($canCreate): ?>
                <form method="post" action="<?= $this->url->href('SceneController', 'create', ['plugin' => 'Diorama', 'project_id' => $task['project_id']]) ?>">
                    <?= $this->form->csrf() ?>
                    <input type="hidden" name="open_scene" value="1">
                    <input type="hidden" name="task_id" value="<?= (int) $task['id'] ?>">
                    <button type="submit" class="btn"><?= t('New scene for this task') ?></button>
                </form>
            <?php endif ?>
        </header>

        <?php if ($scenes !== []): ?>
            <ul class="diorama-task-list">
                <?php foreach ($scenes as $scene): ?>
                    <li>
                        <a href="<?= $this->url->href('StudioController', 'show', ['plugin' => 'Diorama', 'scene_id' => $scene['id']]) ?>">
                            <?= $this->text->e($scene['title']) ?>
                        </a>
                    </li>
                <?php endforeach ?>
            </ul>
        <?php endif ?>
    </section>
<?php endif ?>
