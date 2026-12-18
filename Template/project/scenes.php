<?php $createUrl = $this->url->href('SceneController', 'create', ['plugin' => 'Diorama', 'project_id' => $project['id']]); ?>
<div class="project-header">
    <div class="views-switcher-component">
        <?= $this->render('project_header/views', ['project' => $project, 'filters' => ['search' => '']]) ?>
    </div>
</div>

<section class="diorama-gallery">
    <header class="diorama-heading">
        <h2><?= t('Scenes') ?></h2>
        <?php if ($canCreate): ?>
            <form method="post" action="<?= $createUrl ?>">
                <?= $this->form->csrf() ?>
                <input type="hidden" name="open_scene" value="1">
                <button type="submit" class="btn btn-primary"><?= t('New scene') ?></button>
            </form>
        <?php endif ?>
    </header>

    <?php if ($scenes === []): ?>
        <p><?= t('No scenes yet.') ?></p>
    <?php else: ?>
        <ul class="diorama-grid">
            <?php foreach ($scenes as $scene): ?>
                <li class="panel diorama-card">
                    <a href="<?= $this->url->href('StudioController', 'show', ['plugin' => 'Diorama', 'scene_id' => $scene['id']]) ?>">
                        <span class="diorama-thumbnail">
                            <?php if (str_starts_with($scene['thumbnail'] ?? '', 'data:image/webp;base64,')): ?>
                                <img src="<?= $this->text->e($scene['thumbnail']) ?>" alt="" loading="lazy">
                            <?php else: ?>
                                <i class="fa fa-picture-o" aria-hidden="true"></i>
                            <?php endif ?>
                        </span>
                        <?= $this->text->e($scene['title']) ?>
                    </a>
                    <time datetime="<?= gmdate(DATE_ATOM, (int) $scene['updated_at']) ?>">
                        <?= $this->text->e($this->dt->datetime((int) $scene['updated_at'])) ?>
                    </time>
                </li>
            <?php endforeach ?>
        </ul>
    <?php endif ?>

    <?php if ($canCreate): ?>
        <h3><?= t('Starter scenes') ?></h3>
        <form method="post" action="<?= $createUrl ?>" class="diorama-grid">
            <?= $this->form->csrf() ?>
            <input type="hidden" name="open_scene" value="1">
            <?php foreach ([
                'random-world' => t('Random world'),
                'island-beach' => t('Island beach'),
                'glass-and-chrome' => t('Glass & chrome'),
                'dusk-dunes' => t('Dusk dunes'),
            ] as $preset => $label): ?>
                <button type="submit" class="btn" name="preset" value="<?= $preset ?>"><?= $this->text->e($label) ?></button>
            <?php endforeach ?>
        </form>
    <?php endif ?>
</section>
