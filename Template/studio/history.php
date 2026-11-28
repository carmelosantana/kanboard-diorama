<?php $params = ['plugin' => 'Diorama', 'scene_id' => $sceneId]; ?>
<dialog id="scene-history" aria-labelledby="history-title"
        data-revisions-url="<?= $this->url->href('SceneController', 'revisions', $params) ?>"
        <?php if ($canRestore): ?>
            data-restore-url="<?= $this->url->href('SceneController', 'restore', $params) ?>"
        <?php endif ?>>
    <header data-slot="pane-header">
        <h2 id="history-title"><?= t('History') ?></h2>
        <form method="dialog">
            <button type="submit" data-slot="button" autofocus><?= t('Close') ?></button>
        </form>
    </header>
    <output id="history-status" role="status"></output>
    <ol id="history-revisions"></ol>
</dialog>
