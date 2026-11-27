<!doctype html>
<html>
<head>
    <meta charset="utf-8">
    <title><?= t('Diorama preview') ?></title>
</head>
<body>
<?php if (isset($frameUrl)): ?>
    <iframe id="diorama-frame" title="<?= t('Diorama preview') ?>" sandbox="allow-scripts" src="<?= $this->text->e($frameUrl) ?>" data-assets="<?= $this->text->e($assets) ?>"></iframe>
    <output id="diorama-status" role="status" data-error="<?= t('Could not start the Diorama preview.') ?>"></output>
    <script type="module" nonce="<?= $nonce ?>">
        import {startFrame} from <?= json_encode($assets.'js/lib/bridge.js', JSON_HEX_TAG | JSON_THROW_ON_ERROR) ?>;

        startFrame(document.getElementById('diorama-frame'), document.getElementById('diorama-status'));
    </script>
<?php else: ?>
    <script type="module" id="diorama-boot" nonce="<?= $nonce ?>">
<?php readfile(__DIR__.'/../../Assets/js/lib/bridge.js') ?>
<?php readfile(__DIR__.'/../../Assets/js/lib/module-urls.js') ?>
<?php readfile(__DIR__.'/../../Assets/js/runtime/boot.js') ?>
        startRuntimeFrame(window, location.hash.slice(1));
    </script>
<?php endif ?>
</body>
</html>
