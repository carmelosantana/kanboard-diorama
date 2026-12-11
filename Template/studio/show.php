<!doctype html>
<html lang="<?= $this->text->e($language) ?>" class="<?= $this->text->e($themeClasses ?? 'theme-dark preset-newburgh') ?>">
<head>
    <meta charset="utf-8">
    <meta name="color-scheme" content="<?= $this->text->e($colorScheme ?? 'dark') ?>">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title><?= t('Diorama Studio') ?></title>
    <link rel="stylesheet" href="<?= $this->text->e($harborCss) ?>">
    <link rel="stylesheet" href="<?= $this->text->e($assets.'css/studio.css') ?>">
    <?php if (! empty($themeAutoJs)): ?>
        <script src="<?= $this->text->e($themeAutoJs) ?>"></script>
    <?php endif ?>
</head>
<body>
<div id="shell" data-slot="pane-shell"
     data-scene="<?= htmlspecialchars(json_encode($scene, JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR), ENT_QUOTES, 'UTF-8') ?>"
     <?php if ($saveUrl !== null): ?>
         data-save-url="<?= $this->text->e($saveUrl) ?>"
     <?php endif ?>
     data-csrf="<?= $this->text->e($csrf) ?>">
    <header data-slot="app-bar">
        <?php if ($scene !== null): ?>
            <a data-slot="button" href="<?= $this->url->href('SceneController', 'gallery', ['plugin' => 'Diorama', 'project_id' => $scene['project_id']]) ?>"><?= t('Scenes') ?></a>
        <?php endif ?>
        <h1><?= htmlspecialchars($scene['title'] ?? t('Diorama Studio'), ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?></h1>
        <?php if ($scene !== null): ?>
            <button data-slot="button" id="show-history" type="button" aria-haspopup="dialog"
                    aria-controls="scene-history" disabled><?= t('History') ?></button>
        <?php endif ?>
        <label class="check"><input type="checkbox" id="autorun" checked disabled> <?= t('Live reload') ?></label>
        <button data-slot="button" id="run" type="button" disabled><?= t('Run') ?></button>
    </header>

    <section id="code-pane" data-slot="pane" data-pane="code" aria-label="<?= t('Editor') ?>">
        <div data-slot="pane-header">
            <div data-slot="tabs" id="left-tabs" role="tablist" aria-label="<?= t('Editor') ?>">
                <button id="code-tab" type="button" role="tab" aria-selected="true" aria-controls="editor" data-tab="code"><?= t('Code') ?></button>
                <?php if ($showChat): ?>
                    <button id="chat-tab" type="button" role="tab" aria-selected="false" aria-controls="chat" data-tab="chat" tabindex="-1"><?= t('Chat') ?></button>
                <?php endif ?>
            </div>
            <span id="compile"></span>
        </div>
        <div class="editor" id="editor" role="tabpanel" aria-labelledby="code-tab">
            <pre class="gutter" id="gutter" aria-hidden="true">1</pre>
            <textarea id="code" spellcheck="false" autocomplete="off" autocapitalize="off" aria-label="<?= t('Scene code') ?>">
<?= htmlspecialchars($scene['code'] ?? '', ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?></textarea>
        </div>
        <?php if ($showChat): ?>
            <div class="chat" id="chat" role="tabpanel" aria-labelledby="chat-tab" hidden>
                <div class="chat-log" id="chat-log" role="log"></div>
                <form class="composer" id="composer" method="post"
                      <?php if ($saveUrl !== null): ?>
                          data-chat-url="<?= $this->url->href('SceneChatController', 'send', ['plugin' => 'Diorama', 'scene_id' => $scene['id']]) ?>"
                      <?php endif ?>>
                    <output id="chat-status" role="status"></output>
                    <label for="prompt"><?= t('Describe a change') ?></label>
                    <textarea id="prompt" rows="2"></textarea>
                    <div class="row">
                        <button data-slot="button" id="undo" type="button" disabled><?= t('Undo') ?></button>
                        <button data-slot="button" data-variant="primary" id="send" type="submit" disabled><?= t('Send') ?></button>
                    </div>
                </form>
            </div>
        <?php endif ?>
        <div data-slot="log-viewer" id="log" aria-live="polite"></div>
    </section>
    <div data-slot="pane-splitter" role="separator" aria-orientation="vertical" aria-controls="code-pane"
         aria-label="<?= t('Resize editor') ?>" tabindex="0" data-var="--code-w" data-dir="1"></div>

    <section data-slot="pane" data-pane="viewport" aria-label="<?= t('Viewport') ?>">
        <div id="viewport">
            <iframe id="diorama-frame" title="<?= t('Diorama preview') ?>" sandbox="allow-scripts"
                    src="<?= $this->text->e($frameUrl) ?>" data-assets="<?= $this->text->e($assets) ?>"></iframe>
            <output class="overlay" id="diorama-status" role="status" data-error="<?= t('Could not start the Diorama preview.') ?>"></output>
            <output class="overlay" id="overlay" role="status"></output>
        </div>
    </section>
    <div data-slot="pane-splitter" role="separator" aria-orientation="vertical" aria-controls="inspector"
         aria-label="<?= t('Resize inspector') ?>" tabindex="0" data-var="--insp-w" data-dir="-1"></div>

    <aside id="inspector" data-slot="pane" data-pane="inspector" aria-label="<?= t('Inspector') ?>">
        <section aria-labelledby="dice-heading">
            <h2 data-slot="pane-header" id="dice-heading"><?= t('Dice') ?></h2>
            <div class="dice">
                <button data-slot="button" data-variant="primary" data-roll="*" type="button" disabled><?= t('Roll everything') ?></button>
                <div class="dice-grid">
                    <button data-slot="button" data-roll="sky" type="button" disabled><?= t('Sky') ?></button>
                    <button data-slot="button" data-roll="terrain" type="button" disabled><?= t('Terrain') ?></button>
                    <button data-slot="button" data-roll="materials" type="button" disabled><?= t('Materials') ?></button>
                    <button data-slot="button" data-roll="objects" type="button" disabled><?= t('Objects') ?></button>
                </div>
            </div>
        </section>
        <section aria-labelledby="populate-heading">
            <h2 data-slot="pane-header" id="populate-heading"><?= t('Populate') ?></h2>
            <div class="dice-grid populate" id="populate"></div>
        </section>
        <section aria-labelledby="params-heading">
            <h2 data-slot="pane-header" id="params-heading"><?= t('Parameters') ?></h2>
            <div class="params" id="params"></div>
        </section>
        <section aria-labelledby="render-heading">
            <h2 data-slot="pane-header" id="render-heading"><?= t('Render') ?></h2>
            <div class="still">
                <div data-slot="segmented" id="mode" role="group" aria-label="<?= t('Render mode') ?>">
                    <button type="button" aria-pressed="true" data-mode="live" disabled><?= t('Live') ?></button>
                    <button type="button" aria-pressed="false" data-mode="still" disabled><?= t('Still') ?></button>
                </div>
                <label for="still-samples"><?= t('Samples') ?></label>
                <select id="still-samples" data-slot="select" disabled></select>
                <progress id="progress" aria-label="<?= t('Still refinement') ?>" value="0" hidden></progress>
            </div>
        </section>
        <section aria-labelledby="export-heading">
            <h2 data-slot="pane-header" id="export-heading"><?= t('Export') ?></h2>
            <div class="still">
                <button data-slot="button" id="export" type="button" disabled
                    <?php if ($saveUrl !== null): ?>
                        data-attach-url="<?= $this->text->e($this->url->to('SceneExportController', 'attach', ['plugin' => 'Diorama', 'scene_id' => $scene['id']])) ?>"
                    <?php endif ?>
                ><?= t('Export PNG') ?></button>
            </div>
        </section>
    </aside>

    <footer data-slot="status-bar">
        <span id="st-mode"><?= t('Live') ?></span>
        <button data-slot="button" id="st-look" type="button" aria-pressed="true" disabled><?= t('Diorama look') ?></button>
        <span id="st-gpu" data-state="unknown" aria-live="polite">
            <span id="st-gpu-label"><?= t('GPU unknown') ?></span>
            <a id="st-gpu-help-link" href="#gpu-help" aria-haspopup="dialog" hidden><?= t('Software rendering: GPU acceleration is off') ?></a>
            <span id="st-gpu-backend"></span>
        </span>
    </footer>
</div>
<?php if ($scene !== null): ?>
    <?= $this->render('diorama:studio/history', ['sceneId' => $scene['id'], 'canRestore' => $saveUrl !== null]) ?>
<?php endif ?>
<dialog id="gpu-help" aria-labelledby="gpu-help-title">
    <h2 id="gpu-help-title"><?= t('Enable browser hardware acceleration') ?></h2>
    <ul>
        <li><?= t('Chrome and Edge: In Settings, search for “acceleration” and turn on graphics acceleration when available.') ?></li>
        <li><?= t('Firefox: In Settings → General → Performance, clear “Use recommended performance settings” and enable hardware acceleration when available.') ?></li>
        <li><?= t('Safari: Hardware acceleration is automatic. Check for macOS updates.') ?></li>
    </ul>
    <p><?= t('Restart the browser and reopen Studio.') ?></p>
    <form method="dialog">
        <button type="submit" data-slot="button"><?= t('Close') ?></button>
    </form>
</dialog>
<script type="module" nonce="<?= $nonce ?>">
    import {startStudio} from <?= json_encode($assets.'js/studio.js', JSON_HEX_TAG | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR) ?>;

    startStudio();

    const gpuHelp = document.getElementById('gpu-help');
    document.getElementById('st-gpu-help-link').addEventListener('click', event => {
        event.preventDefault();
        gpuHelp.showModal();
    });

    const shell = document.getElementById('shell');
    const phone = matchMedia('(max-width: 820px)');
    const tabs = Array.from(document.querySelectorAll('#left-tabs [role="tab"]'));
    const selectTab = (selected) => {
        for (const tab of tabs) {
            const active = tab === selected;
            tab.setAttribute('aria-selected', active);
            tab.tabIndex = active || (!selected && tab === tabs[0]) ? 0 : -1;
            document.getElementById(tab.getAttribute('aria-controls')).hidden = !active;
        }
    };
    const selectForLayout = () => {
        const selected = phone.matches && document.getElementById('composer')?.dataset.chatUrl ? tabs[1] : tabs[0];
        const tabHadFocus = tabs.includes(document.activeElement);
        selectTab(selected);
        if (tabHadFocus) (selected ?? tabs[0]).focus();
    };
    phone.addEventListener('change', selectForLayout);
    selectForLayout();
    for (const [index, tab] of tabs.entries()) {
        tab.addEventListener('click', () => selectTab(tab));
        tab.addEventListener('keydown', (event) => {
            const destinations = {
                ArrowLeft: (index + tabs.length - 1) % tabs.length,
                ArrowRight: (index + 1) % tabs.length,
                Home: 0,
                End: tabs.length - 1,
            };
            const next = tabs[destinations[event.key]];
            if (!next) return;
            event.preventDefault();
            selectTab(next);
            next.focus();
        });
    }

    for (const splitter of document.querySelectorAll('[data-slot="pane-splitter"]')) {
        const pane = document.getElementById(splitter.getAttribute('aria-controls'));
        const direction = Number(splitter.dataset.dir);
        const width = () => pane.getBoundingClientRect().width;
        const other = document.getElementById(direction === 1 ? 'inspector' : 'code-pane');
        const maxWidth = () => Math.max(160, shell.clientWidth - other.getBoundingClientRect().width - 242);
        const resize = (target) => {
            shell.style.setProperty(splitter.dataset.var, Math.min(maxWidth(), Math.max(160, target)) + 'px');
        };
        splitter.setAttribute('aria-valuemin', 160);
        const observer = new ResizeObserver(() => {
            if (phone.matches) return;
            splitter.setAttribute('aria-valuenow', Math.round(width()));
            splitter.setAttribute('aria-valuemax', Math.round(maxWidth()));
        });
        observer.observe(pane);
        observer.observe(other);
        observer.observe(shell);
        splitter.addEventListener('keydown', (event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            event.preventDefault();
            const step = event.shiftKey ? 64 : 16;
            resize(width() + step * direction * (event.key === 'ArrowRight' ? 1 : -1));
        });
        let drag;
        splitter.addEventListener('pointerdown', (event) => {
            if (drag || event.button !== 0) return;
            splitter.setPointerCapture(event.pointerId);
            drag = {id: event.pointerId, x: event.clientX, width: width()};
            splitter.dataset.dragging = '';
        });
        splitter.addEventListener('pointermove', (event) => {
            if (drag?.id === event.pointerId) resize(drag.width + direction * (event.clientX - drag.x));
        });
        splitter.addEventListener('lostpointercapture', (event) => {
            if (drag?.id !== event.pointerId) return;
            drag = undefined;
            delete splitter.dataset.dragging;
        });
    }
</script>
</body>
</html>
