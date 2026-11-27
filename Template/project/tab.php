<?php if ($canView): ?>
    <li <?= $this->app->checkMenuSelection('SceneController', 'gallery', 'Diorama') ?>>
        <?= $this->url->icon('picture-o', t('Scenes'), 'SceneController', 'gallery', [
            'plugin' => 'Diorama',
            'project_id' => $project['id'],
        ], false, 'diorama-tab') ?>
    </li>
<?php endif ?>
